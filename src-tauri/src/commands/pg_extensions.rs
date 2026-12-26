use crate::{
    error::{AppError, AppResult},
    services::database_access,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool, Row};
use tauri::State;

// Keep installed extensions visible even when their control files were removed.
const CATALOG: &str = r#"
SELECT coalesce(a.name, e.extname)::text AS name,
       e.extversion AS installed_version, a.default_version, coalesce(n.nspname, v.schema)::text AS schema,
       coalesce(pg_catalog.obj_description(e.oid,'pg_extension'), a.comment, '') AS description,
       a.name IS NOT NULL AND (r.rolsuper OR coalesce(NOT v.superuser, false) OR
         (pg_catalog.has_database_privilege(current_database(), 'CREATE') AND
          coalesce((to_jsonb(v)->>'trusted')::boolean, false))) AS can_install,
       e.oid IS NOT NULL AND pg_catalog.pg_has_role(e.extowner, 'USAGE') AS can_manage,
       CASE WHEN a.default_version IS NOT NULL AND e.extversion <> a.default_version THEN EXISTS (
         SELECT 1 FROM pg_catalog.pg_extension_update_paths(a.name) p
         WHERE p.source = e.extversion AND p.target = a.default_version AND p.path IS NOT NULL
       ) ELSE false END AS update_available
FROM pg_catalog.pg_available_extensions a
FULL JOIN pg_catalog.pg_extension e ON e.extname = a.name
LEFT JOIN pg_catalog.pg_available_extension_versions v ON v.name=a.name AND v.version=a.default_version
LEFT JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace
CROSS JOIN pg_catalog.pg_roles r
WHERE r.rolname=current_user AND ($1::text IS NULL OR coalesce(a.name,e.extname)::text=$1)
ORDER BY e.extversion IS NULL, coalesce(a.name,e.extname)
"#;

// Follow internal and automatic objects (e.g. the array type of an extension
// type). A user column referencing one of these must appear in the preview.
const DEPENDENTS: &str = r#"
WITH RECURSIVE owned(classid,objid,objsubid) AS (
  SELECT 'pg_catalog.pg_extension'::regclass::oid, oid, 0
  FROM pg_catalog.pg_extension WHERE extname=$1
  UNION
  SELECT d.classid,d.objid,d.objsubid FROM pg_catalog.pg_depend d
  JOIN owned o ON (d.refclassid,d.refobjid)=(o.classid,o.objid)
              AND (o.objsubid=0 OR o.objsubid=d.refobjsubid)
  WHERE d.deptype IN ('e','i','a','x','P','S')
)
SELECT DISTINCT pg_catalog.pg_describe_object(d.classid,d.objid,d.objsubid) AS object_name
FROM pg_catalog.pg_depend d
JOIN owned o ON (d.refclassid,d.refobjid)=(o.classid,o.objid)
            AND (o.objsubid=0 OR o.objsubid=d.refobjsubid)
WHERE d.deptype='n' AND NOT EXISTS (
  SELECT 1 FROM owned m WHERE (m.classid,m.objid)=(d.classid,d.objid)
    AND (m.objsubid=0 OR m.objsubid=d.objsubid))
ORDER BY object_name
"#;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Extension {
    name: String,
    installed_version: Option<String>,
    default_version: Option<String>,
    schema: Option<String>,
    description: String,
    can_install: bool,
    can_manage: bool,
    update_available: bool,
}

async fn catalog(conn: &mut PgConnection, name: Option<&str>) -> AppResult<Vec<Extension>> {
    let rows = sqlx::query(CATALOG).bind(name).fetch_all(conn).await?;
    rows.into_iter()
        .map(|r| {
            Ok(Extension {
                name: r.try_get("name")?,
                installed_version: r.try_get("installed_version")?,
                default_version: r.try_get("default_version")?,
                schema: r.try_get("schema")?,
                description: r.try_get("description")?,
                can_install: r.try_get("can_install")?,
                can_manage: r.try_get("can_manage")?,
                update_available: r.try_get("update_available")?,
            })
        })
        .collect()
}

async fn pool(
    state: &AppState,
    session_id: &str,
    database: &str,
    write: bool,
) -> AppResult<PgPool> {
    if database.trim().is_empty() {
        return Err(AppError::InvalidInput(crate::i18n::tr!("请选择数据库").into()));
    }
    let session = state.local.get_session(session_id).await?;
    database_access::check(session.allowed_databases.as_deref(), database)?;
    if write && session.read_only {
        return Err(AppError::ReadOnly(crate::i18n::tr!("只读会话不能变更扩展").into()));
    }
    state
        .connected(session_id)
        .await?
        .adapter
        .postgres_pool(database)
        .await
}

#[tauri::command]
pub async fn pg_extension_catalog(
    state: State<'_, AppState>,
    session_id: String,
    database: String,
) -> AppResult<Vec<Extension>> {
    let pool = pool(&state, &session_id, &database, false).await?;
    let mut conn = pool.acquire().await?;
    catalog(&mut conn, None).await
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    Install,
    Update,
    Remove,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    name: String,
    operation: Operation,
    installed_version: Option<String>,
    target_version: Option<String>,
}

#[derive(Serialize)]
pub struct Preview {
    sql: String,
    dependents: Vec<String>,
}

fn statement(item: &Extension, change: &Change) -> AppResult<String> {
    let denied = || AppError::InvalidInput(crate::i18n::tr!("当前用户没有此操作所需的数据库或扩展权限").into());
    let stale = || AppError::InvalidInput(crate::i18n::tr!("扩展版本或可用更新已变化，请刷新列表").into());
    if item.installed_version != change.installed_version {
        return Err(stale());
    }
    let name = format!("\"{}\"", item.name.replace('"', "\"\""));
    if change.operation == Operation::Remove {
        if item.installed_version.is_none() || change.target_version.is_some() {
            return Err(stale());
        }
        if !item.can_manage {
            return Err(denied());
        }
        return Ok(format!("DROP EXTENSION {name} RESTRICT"));
    }
    let version = item.default_version.as_ref().ok_or_else(stale)?;
    if change.target_version.as_ref() != Some(version) {
        return Err(stale());
    }
    let target = format!("E'{}'", version.replace('\\', "\\\\").replace('\'', "''"));
    if change.operation == Operation::Install {
        if item.installed_version.is_some() {
            return Err(stale());
        }
        if !item.can_install {
            return Err(denied());
        }
        Ok(format!("CREATE EXTENSION {name} VERSION {target}"))
    } else {
        if !item.update_available {
            return Err(stale());
        }
        if !item.can_manage {
            return Err(denied());
        }
        Ok(format!("ALTER EXTENSION {name} UPDATE TO {target}"))
    }
}

async fn checked_sql(conn: &mut PgConnection, change: &Change) -> AppResult<String> {
    let item = catalog(conn, Some(&change.name))
        .await?
        .pop()
        .ok_or_else(|| AppError::NotFound(crate::i18n::tr!("服务器目录中未找到该扩展，请刷新列表").into()))?;
    statement(&item, change)
}

#[tauri::command]
pub async fn pg_extension_preview(
    state: State<'_, AppState>,
    session_id: String,
    database: String,
    change: Change,
) -> AppResult<Preview> {
    let pool = pool(&state, &session_id, &database, false).await?;
    let mut conn = pool.acquire().await?;
    let sql = checked_sql(&mut conn, &change).await?;
    let dependents = if change.operation == Operation::Remove {
        sqlx::query_scalar(DEPENDENTS)
            .bind(&change.name)
            .fetch_all(&mut *conn)
            .await?
    } else {
        Vec::new()
    };
    Ok(Preview { sql, dependents })
}

#[tauri::command]
pub async fn pg_extension_apply(
    state: State<'_, AppState>,
    session_id: String,
    database: String,
    change: Change,
) -> AppResult<()> {
    let pool = pool(&state, &session_id, &database, true).await?;
    let mut tx = pool.begin().await?;
    // Serialize competing updates from DBFolio before checking the expected version.
    sqlx::query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(current_database()), pg_catalog.hashtext($1))")
        .bind(&change.name).execute(&mut *tx).await?;
    let sql = checked_sql(&mut tx, &change).await?;
    sqlx::query(&sql).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_catalog_names_checks_versions_and_never_emits_cascade() {
        let mut ext = Extension {
            name: "odd\"name".into(),
            installed_version: None,
            default_version: Some("1'2".into()),
            schema: None,
            description: String::new(),
            can_install: true,
            can_manage: false,
            update_available: false,
        };
        let mut change = Change {
            name: ext.name.clone(),
            installed_version: None,
            target_version: ext.default_version.clone(),
            operation: Operation::Install,
        };
        assert_eq!(
            statement(&ext, &change).unwrap(),
            "CREATE EXTENSION \"odd\"\"name\" VERSION E'1''2'"
        );
        ext.can_install = false;
        assert!(statement(&ext, &change).is_err());
        ext.installed_version = Some("1.0".into());
        change.operation = Operation::Update;
        assert!(statement(&ext, &change).is_err());
        change.installed_version = ext.installed_version.clone();
        ext.can_manage = true;
        assert!(statement(&ext, &change).is_err());
        ext.update_available = true;
        assert!(statement(&ext, &change)
            .unwrap()
            .starts_with("ALTER EXTENSION"));
        change.operation = Operation::Remove;
        change.target_version = None;
        assert!(statement(&ext, &change).unwrap().ends_with(" RESTRICT"));
        ext.can_manage = false;
        assert!(statement(&ext, &change).is_err());
    }

    #[tokio::test]
    #[ignore = "需要 DBFOLIO_TEST_PG_PORT 指向隔离 PG，数据库中可用且尚未启用 hstore；所有变更均回滚"]
    async fn postgres_extension_catalog_lifecycle_and_restrict() {
        use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
        let port: u16 = std::env::var("DBFOLIO_TEST_PG_PORT")
            .unwrap()
            .parse()
            .unwrap();
        let db = std::env::var("DBFOLIO_TEST_PG_EXTENSION_DATABASE")
            .unwrap_or_else(|_| "postgres".into());
        let options = PgConnectOptions::new()
            .host("127.0.0.1")
            .port(port)
            .username("postgres")
            .database(&db);
        let pool = PgPoolOptions::new().connect_with(options).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        let item = catalog(&mut tx, Some("hstore"))
            .await
            .unwrap()
            .pop()
            .unwrap();
        let version = item.default_version.unwrap();
        let mut change = Change {
            name: "hstore".into(),
            operation: Operation::Install,
            installed_version: None,
            target_version: Some(version.clone()),
        };
        let install = checked_sql(&mut tx, &change).await.unwrap();
        sqlx::query(&install).execute(&mut *tx).await.unwrap();
        let installed = catalog(&mut tx, Some("hstore"))
            .await
            .unwrap()
            .pop()
            .unwrap();
        assert_eq!(installed.installed_version.as_ref(), Some(&version));
        assert!(installed.schema.is_some());
        assert!(checked_sql(&mut tx, &change).await.is_err());
        sqlx::query("CREATE TEMP TABLE pg_ext_qa_dependents(attrs hstore, multiple hstore[])")
            .execute(&mut *tx)
            .await
            .unwrap();
        let dependencies: Vec<String> = sqlx::query_scalar(DEPENDENTS)
            .bind("hstore")
            .fetch_all(&mut *tx)
            .await
            .unwrap();
        for col in ["attrs", "multiple"] {
            assert!(
                dependencies
                    .iter()
                    .any(|d| d.contains("pg_ext_qa_dependents") && d.contains(col)),
                "{dependencies:?}"
            );
        }
        change.operation = Operation::Remove;
        change.installed_version = Some(version.clone());
        change.target_version = None;
        let drop_sql = checked_sql(&mut tx, &change).await.unwrap();
        sqlx::query("SAVEPOINT drop_check")
            .execute(&mut *tx)
            .await
            .unwrap();
        assert!(sqlx::query(&drop_sql).execute(&mut *tx).await.is_err());
        sqlx::query("ROLLBACK TO SAVEPOINT drop_check")
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query("DROP TABLE pg_ext_qa_dependents")
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query(&drop_sql).execute(&mut *tx).await.unwrap();
        let prior: String = sqlx::query_scalar(
            "SELECT p.source FROM pg_catalog.pg_extension_update_paths('hstore') p
             JOIN pg_catalog.pg_available_extension_versions v ON v.name='hstore' AND v.version=p.source
             WHERE p.target=$1 AND p.source<>p.target AND p.path IS NOT NULL
             ORDER BY length(p.path), p.source LIMIT 1")
            .bind(&version).fetch_one(&mut *tx).await.unwrap();
        let install_old = format!(
            "CREATE EXTENSION hstore VERSION E'{}'",
            prior.replace('\\', "\\\\").replace('\'', "''")
        );
        sqlx::query(&install_old).execute(&mut *tx).await.unwrap();
        change.operation = Operation::Update;
        change.installed_version = Some(prior);
        change.target_version = Some(version.clone());
        let upgrade = checked_sql(&mut tx, &change).await.unwrap();
        sqlx::query(&upgrade).execute(&mut *tx).await.unwrap();
        assert_eq!(
            catalog(&mut tx, Some("hstore")).await.unwrap()[0]
                .installed_version
                .as_ref(),
            Some(&version)
        );
        tx.rollback().await.unwrap();
    }
}
