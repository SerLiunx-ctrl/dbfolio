use super::{
    column_edit,
    create_table::{DraftColumn, DraftForeignKey, DraftIndex, TableDraft},
    database_access,
    database_design::DesignPlan,
    ddl::{IndexColumnSpec, TableOptions},
    mysql_schema::mysql_column_definitions,
};
use crate::{
    error::{AppError, AppResult},
    meta::Engine,
    state::AppState,
    tasks,
};
use serde::{Deserialize, Serialize};
use sqlparser::dialect::MySqlDialect;
use sqlx::{mysql::MySqlRow, MySqlConnection, Row};
use std::{collections::BTreeMap, time::Duration};

const TABLE_LIMIT: usize = 32;
const COLUMN_LIMIT: usize = 128;
const KEY_LIMIT: usize = 32;
const PLAN_LIMIT: usize = 256 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportBaseline {
    pub session_id: String,
    pub design: DesignPlan,
    pub protected_tables: BTreeMap<String, Vec<String>>,
    pub reserved_names: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, PartialEq, Eq)]
struct TableSource {
    name: String,
    kind: String,
    engine: Option<String>,
    charset: Option<String>,
    collation: Option<String>,
    comment: String,
    row_format: Option<String>,
    create_options: String,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidInput(message.into())
}

fn identifier(name: &str) -> String {
    format!("`{}`", name.replace('`', "``"))
}

fn validate_database(database: &str) -> AppResult<()> {
    if database.is_empty()
        || database.trim() != database
        || database.chars().count() > 64
        || database.chars().any(char::is_control)
        || database.contains(['.', '/', '\\'])
    {
        return Err(invalid(crate::i18n::tr!("请选择有效的 MySQL 数据库")));
    }
    if matches!(
        database.to_ascii_lowercase().as_str(),
        "mysql" | "information_schema" | "performance_schema" | "sys" | "ndbinfo"
    ) {
        return Err(invalid(crate::i18n::tr!("请选择业务数据库，系统数据库不支持设计导入")));
    }
    Ok(())
}

pub async fn import(state: &AppState, session_id: &str, database: &str) -> AppResult<ImportBaseline> {
    validate_database(database)?;
    let _session = state.session_lock(session_id).await;
    let session = state.local.get_session(session_id).await?;
    if session.engine != Engine::Mysql {
        return Err(invalid(crate::i18n::tr!("现有结构导入目前仅支持 MySQL")));
    }
    database_access::check(session.allowed_databases.as_deref(), database)?;
    let connected = state.connected(session_id).await?;
    let timeout = Duration::from_secs(connected.adapter.query_timeout_secs());
    tokio::time::timeout(timeout, async {
        let mut conn = connected.adapter.mysql_connection(database, false).await?;
        read_baseline(&mut conn, session_id, database).await
    })
    .await
    .map_err(|_| AppError::Connection(crate::i18n::tr!("读取 MySQL 结构超时，请重试").into()))?
}

async fn inventory(conn: &mut MySqlConnection, database: &str) -> AppResult<Vec<TableSource>> {
    let rows = sqlx::query(
        "SELECT t.TABLE_NAME, t.TABLE_TYPE, t.ENGINE, t.TABLE_COLLATION, \
                COALESCE(t.TABLE_COMMENT, '') AS TABLE_COMMENT, t.ROW_FORMAT, \
                COALESCE(t.CREATE_OPTIONS, '') AS CREATE_OPTIONS, c.CHARACTER_SET_NAME \
         FROM information_schema.TABLES t \
         LEFT JOIN information_schema.COLLATIONS c ON c.COLLATION_NAME = t.TABLE_COLLATION \
         WHERE t.TABLE_SCHEMA = ? AND BINARY t.TABLE_SCHEMA = BINARY ? \
         ORDER BY BINARY t.TABLE_NAME LIMIT 513",
    )
    .bind(database)
    .bind(database)
    .fetch_all(&mut *conn)
    .await?;
    if rows.len() > 512 {
        return Err(invalid(crate::i18n::tr!("数据库可见对象过多，最多支持 512 个可见对象")));
    }
    rows.iter()
        .map(|row| {
            Ok(TableSource {
                name: row.try_get("TABLE_NAME")?,
                kind: row.try_get("TABLE_TYPE")?,
                engine: row.try_get("ENGINE")?,
                charset: row.try_get("CHARACTER_SET_NAME")?,
                collation: row.try_get("TABLE_COLLATION")?,
                comment: row.try_get_unchecked("TABLE_COMMENT")?,
                row_format: row.try_get("ROW_FORMAT")?,
                create_options: row.try_get("CREATE_OPTIONS")?,
            })
        })
        .collect()
}

async fn index_query(conn: &mut MySqlConnection) -> AppResult<String> {
    let features = sqlx::query_scalar::<_, String>(
        "SELECT COLUMN_NAME FROM information_schema.COLUMNS \
         WHERE TABLE_SCHEMA = 'information_schema' AND TABLE_NAME = 'STATISTICS' \
         AND COLUMN_NAME IN ('IS_VISIBLE', 'IGNORED', 'EXPRESSION')",
    )
    .fetch_all(&mut *conn)
    .await?;
    let has = |name: &str| features.iter().any(|item| item.eq_ignore_ascii_case(name));
    let visible = if has("IS_VISIBLE") { "IS_VISIBLE" } else { "'YES'" };
    let ignored = if has("IGNORED") { "IGNORED" } else { "'NO'" };
    let expression = if has("EXPRESSION") { "EXPRESSION" } else { "NULL" };
    Ok(format!(
        "SELECT INDEX_NAME, COLUMN_NAME, CAST(NON_UNIQUE AS UNSIGNED) AS NON_UNIQUE, \
                COLLATION, CAST(SUB_PART AS UNSIGNED) AS SUB_PART, INDEX_TYPE, INDEX_COMMENT, \
                {visible} AS DW_VISIBLE, {ignored} AS DW_IGNORED, {expression} AS DW_EXPRESSION \
         FROM information_schema.STATISTICS \
         WHERE TABLE_SCHEMA = ? AND BINARY TABLE_SCHEMA = BINARY ? \
         AND TABLE_NAME = ? AND BINARY TABLE_NAME = BINARY ? \
         ORDER BY BINARY INDEX_NAME, SEQ_IN_INDEX LIMIT 1057"
    ))
}

fn import_column(
    row: &MySqlRow,
    table: &TableSource,
    mariadb: bool,
    restrictions: &mut Vec<String>,
) -> AppResult<DraftColumn> {
    let name: String = row.try_get("COLUMN_NAME")?;
    let raw_type: String = row.try_get("COLUMN_TYPE")?;
    let raw_default: Option<String> = row.try_get_unchecked("COLUMN_DEFAULT")?;
    let collation: Option<String> = row.try_get("COLLATION_NAME")?;
    let raw_extra: String = row.try_get("EXTRA")?;
    let extra = raw_extra.to_ascii_lowercase();
    let (data_type, unsigned) = raw_type.strip_suffix(" unsigned").map_or_else(
        || (raw_type.clone(), false),
        |ty| (ty.to_owned(), true),
    );
    let parsed = column_edit::data_type(&MySqlDialect {}, &data_type);
    let data_type = match parsed {
        Ok(ty) => ty.to_string(),
        Err(_) => {
            restrictions.push(crate::i18n::fmt!("字段「{name}」包含未表示的 MySQL 类型属性", name = name));
            data_type
        }
    };
    if collation.is_some() && collation != table.collation {
        restrictions.push(crate::i18n::fmt!("字段「{name}」使用独立字符集或排序规则", name = name));
    }
    let default_timestamp = column_edit::current_timestamp(Engine::Mysql, &data_type).ok();
    let timestamp_matches = |value: &str| {
        default_timestamp.as_ref().is_some_and(|expected| {
            value.eq_ignore_ascii_case(expected)
                || expected == "CURRENT_TIMESTAMP" && value.eq_ignore_ascii_case("CURRENT_TIMESTAMP()")
        })
    };
    let auto_increment = extra == "auto_increment";
    let on_update = extra
        .strip_prefix("default_generated ")
        .unwrap_or(&extra)
        .strip_prefix("on update ")
        .filter(|value| timestamp_matches(value));
    if !(extra.is_empty() || auto_increment || extra == "default_generated" || on_update.is_some()) {
        restrictions.push(crate::i18n::fmt!("字段「{name}」包含生成列、不可见属性或未表示的扩展定义", name = name));
    }
    let nullable = row.try_get::<String, _>("IS_NULLABLE")? == "YES";
    let (default_mode, default_value) = match raw_default {
        Some(value) if timestamp_matches(&value) => ("timestamp", String::new()),
        Some(value) => {
            if extra.contains("default_generated") || mariadb || value.chars().any(char::is_control) {
                restrictions.push(crate::i18n::fmt!("字段「{name}」使用表达式默认值或未表示的默认值格式", name = name));
            }
            ("literal", value)
        }
        None if nullable => ("null", String::new()),
        None => ("none", String::new()),
    };
    Ok(DraftColumn {
        name,
        data_type,
        nullable,
        primary_key: false,
        auto_increment,
        unsigned,
        default_mode: default_mode.to_owned(),
        default_value,
        comment: row.try_get("COLUMN_COMMENT")?,
        on_update: on_update.map_or_else(String::new, |_| "CURRENT_TIMESTAMP".into()),
    })
}

async fn read_tables(
    conn: &mut MySqlConnection,
    database: &str,
    source: &TableSource,
    index_sql: &str,
    mariadb: bool,
    visible_tables: &[&TableSource],
) -> AppResult<(TableDraft, Vec<String>)> {
    let mut restrictions = Vec::new();
    if source.engine.as_deref() != Some("InnoDB") {
        restrictions.push(crate::i18n::tr!("表使用非 InnoDB 存储引擎").into());
    }
    if !source.create_options.is_empty() {
        restrictions.push(crate::i18n::tr!("表使用分区或未表示的高级表选项").into());
    }
    if source.name.trim() != source.name || source.name.chars().any(char::is_control) || source.name.contains(['.', '/', '\\']) {
        restrictions.push(crate::i18n::tr!("表名包含现有设计无法生成 DDL 的字符").into());
    }
    let name = &source.name;
    let rows = sqlx::query(
        "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLLATION_NAME, COLUMN_COMMENT \
         FROM information_schema.COLUMNS \
         WHERE TABLE_SCHEMA = ? AND BINARY TABLE_SCHEMA = BINARY ? \
         AND TABLE_NAME = ? AND BINARY TABLE_NAME = BINARY ? \
         ORDER BY ORDINAL_POSITION LIMIT 129",
    )
    .bind(database)
    .bind(database)
    .bind(name)
    .bind(name)
    .fetch_all(&mut *conn)
    .await?;
    if rows.is_empty() || rows.len() > COLUMN_LIMIT {
        return Err(invalid(crate::i18n::fmt!("表「{name}」须有可读取的字段，每表最多 128 个字段", name = name)));
    }
    let mut columns = rows.iter()
        .map(|row| import_column(row, source, mariadb, &mut restrictions))
        .collect::<AppResult<Vec<_>>>()?;

    let rows = sqlx::query(index_sql)
        .bind(database)
        .bind(database)
        .bind(name)
        .bind(name)
        .fetch_all(&mut *conn)
        .await?;
    if rows.len() > 1056 {
        return Err(invalid(crate::i18n::fmt!("表「{name}」索引定义过多", name = name)));
    }
    let mut primary = Vec::new();
    let mut indexes = BTreeMap::new();
    for row in &rows {
        let index: String = row.try_get("INDEX_NAME")?;
        let column: Option<String> = row.try_get("COLUMN_NAME")?;
        let unique = row.try_get::<u64, _>("NON_UNIQUE")? == 0;
        let desc = row.try_get::<Option<String>, _>("COLLATION")?.as_deref() == Some("D");
        if row.try_get::<Option<u64>, _>("SUB_PART")?.is_some()
            || row.try_get::<String, _>("INDEX_TYPE")? != "BTREE"
            || !row.try_get::<String, _>("INDEX_COMMENT")?.is_empty()
            || row.try_get::<String, _>("DW_VISIBLE")? != "YES"
            || row.try_get::<String, _>("DW_IGNORED")? != "NO"
            || row.try_get_unchecked::<Option<String>, _>("DW_EXPRESSION")?.is_some()
        {
            restrictions.push(crate::i18n::fmt!("索引「{index}」包含表达式、前缀、可见性或其他高级属性", index = index));
        }
        let Some(column) = column else {
            restrictions.push(crate::i18n::fmt!("索引「{index}」使用未表示的表达式字段", index = index));
            continue;
        };
        if !columns.iter().any(|item| item.name == column) {
            return Err(invalid(crate::i18n::fmt!("表「{name}」的索引字段元数据变动，请重新导入", name = name)));
        }
        if index == "PRIMARY" {
            if desc {
                restrictions.push(crate::i18n::tr!("主键包含降序字段").into());
            }
            primary.push(column);
        } else {
            indexes.entry(index.clone()).or_insert_with(|| DraftIndex { name: index, columns: vec![], unique })
                .columns.push(IndexColumnSpec { name: column, desc });
        }
    }
    if indexes.len() > KEY_LIMIT {
        return Err(invalid(crate::i18n::fmt!("表「{name}」最多支持 32 个索引", name = name)));
    }
    for column in &mut columns {
        column.primary_key = primary.contains(&column.name);
    }
    if !columns.iter().filter(|column| column.primary_key).map(|column| &column.name).eq(&primary) {
        restrictions.push(crate::i18n::tr!("复合主键顺序与字段顺序不同").into());
    }

    let rows = sqlx::query(
        "SELECT k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, \
                k.REFERENCED_TABLE_SCHEMA, r.DELETE_RULE, r.UPDATE_RULE \
         FROM information_schema.KEY_COLUMN_USAGE k \
         JOIN information_schema.REFERENTIAL_CONSTRAINTS r \
           ON BINARY k.CONSTRAINT_NAME = BINARY r.CONSTRAINT_NAME \
          AND BINARY k.CONSTRAINT_SCHEMA = BINARY r.CONSTRAINT_SCHEMA \
          AND BINARY k.TABLE_NAME = BINARY r.TABLE_NAME \
         WHERE k.TABLE_SCHEMA = ? AND BINARY k.TABLE_SCHEMA = BINARY ? \
         AND k.TABLE_NAME = ? AND BINARY k.TABLE_NAME = BINARY ? AND k.REFERENCED_TABLE_NAME IS NOT NULL \
         ORDER BY BINARY k.CONSTRAINT_NAME, k.ORDINAL_POSITION LIMIT 1025",
    )
    .bind(database)
    .bind(database)
    .bind(name)
    .bind(name)
    .fetch_all(&mut *conn)
    .await?;
    if rows.len() > 1024 {
        return Err(invalid(crate::i18n::fmt!("表「{name}」外键定义过多", name = name)));
    }
    let mut foreign_keys = BTreeMap::new();
    for row in &rows {
        let key: String = row.try_get("CONSTRAINT_NAME")?;
        let ref_database: String = row.try_get("REFERENCED_TABLE_SCHEMA")?;
        let ref_table: String = row.try_get("REFERENCED_TABLE_NAME")?;
        if ref_database != database || !visible_tables.iter().any(|candidate| candidate.name == ref_table) {
            restrictions.push(crate::i18n::fmt!("外键「{key}」引用导入范围以外的表", key = key));
        }
        let column: String = row.try_get("COLUMN_NAME")?;
        if !columns.iter().any(|item| item.name == column) {
            return Err(invalid(crate::i18n::fmt!("表「{name}」的外键字段元数据变动，请重新导入", name = name)));
        }
        let definition = DraftForeignKey {
            name: key.clone(),
            columns: vec![],
            ref_table,
            ref_schema: (ref_database != database).then_some(ref_database),
            ref_columns: vec![],
            on_delete: row.try_get("DELETE_RULE")?,
            on_update: row.try_get("UPDATE_RULE")?,
        };
        let entry = foreign_keys.entry(key).or_insert(definition);
        entry.columns.push(column);
        entry.ref_columns.push(row.try_get("REFERENCED_COLUMN_NAME")?);
    }
    if foreign_keys.len() > KEY_LIMIT {
        return Err(invalid(crate::i18n::fmt!("表「{name}」最多支持 32 个外键", name = name)));
    }

    let checks = sqlx::query_scalar::<_, String>(
        "SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS \
         WHERE TABLE_SCHEMA = ? AND BINARY TABLE_SCHEMA = BINARY ? \
         AND TABLE_NAME = ? AND BINARY TABLE_NAME = BINARY ? AND CONSTRAINT_TYPE = 'CHECK' \
         ORDER BY BINARY CONSTRAINT_NAME LIMIT 33",
    )
    .bind(database)
    .bind(database)
    .bind(name)
    .bind(name)
    .fetch_all(&mut *conn)
    .await?;
    if !checks.is_empty() {
        restrictions.push(crate::i18n::tr!("表包含当前草案不表示的 CHECK 约束").into());
    }
    let native_ddl: String = sqlx::query(&format!(
        "SHOW CREATE TABLE {}.{}",
        identifier(database),
        identifier(name),
    ))
    .fetch_one(&mut *conn)
    .await?
    .try_get_unchecked(1)?;
    let definitions = mysql_column_definitions(&native_ddl);
    if definitions.len() != columns.len() || columns.iter().any(|column| !definitions.contains_key(&column.name)) {
        return Err(invalid(crate::i18n::fmt!("表「{name}」的可见字段与原生定义不一致，请检查权限或重新导入", name = name)));
    }
    restrictions.sort_unstable();
    restrictions.dedup();
    Ok((TableDraft {
        schema: None,
        table: name.clone(),
        columns,
        indexes: indexes.into_values().collect(),
        foreign_keys: foreign_keys.into_values().collect(),
        options: TableOptions {
            engine: source.engine.clone(),
            charset: source.charset.clone(),
            collation: source.collation.clone(),
            comment: (!source.comment.is_empty()).then(|| source.comment.clone()),
            row_format: source.row_format.as_ref().map(|value| value.to_ascii_uppercase()),
            ..TableOptions::default()
        },
    }, restrictions))
}

pub(super) async fn read_baseline(
    conn: &mut MySqlConnection,
    session_id: &str,
    database: &str,
) -> AppResult<ImportBaseline> {
    validate_database(database)?;
    tasks::checkpoint()?;
    let sources = inventory(conn, database).await?;
    let selected: Vec<_> = sources.iter().filter(|source| source.kind == "BASE TABLE").collect();
    if selected.is_empty() || selected.len() > TABLE_LIMIT {
        return Err(invalid(crate::i18n::tr!("请选择包含可见基础表的数据库，单份方案最多导入 32 张表")));
    }
    let reserved_names: Vec<_> = sources.iter()
        .filter(|source| source.kind != "BASE TABLE")
        .map(|source| source.name.clone())
        .collect();
    let casefold: std::collections::HashSet<_> = sources.iter().map(|source| source.name.to_lowercase()).collect();
    if casefold.len() != sources.len() {
        return Err(invalid(crate::i18n::tr!("数据库包含名称仅大小写不同的对象，当前无法安全生成结构迁移")));
    }
    let server: String = sqlx::query_scalar("SELECT VERSION()").fetch_one(&mut *conn).await?;
    let mariadb = server.to_ascii_lowercase().contains("mariadb");
    let index_sql = index_query(conn).await?;
    let mut protected_tables = BTreeMap::new();
    let mut tables = Vec::with_capacity(selected.len());
    for (position, source) in selected.iter().enumerate() {
        tasks::checkpoint()?;
        tasks::progress(position as u64, Some(selected.len() as u64), crate::i18n::fmt!("正在读取表「{}」", source.name));
        let (table, restrictions) = read_tables(conn, database, source, &index_sql, mariadb, &selected).await?;
        if !restrictions.is_empty() {
            protected_tables.insert(source.name.clone(), restrictions);
        }
        tables.push(table);
    }
    if sources != inventory(conn, database).await? {
        return Err(invalid(crate::i18n::tr!("读取期间数据库对象发生变化，请重新导入")));
    }
    tasks::checkpoint()?;
    tasks::progress(tables.len() as u64, Some(tables.len() as u64), crate::i18n::tr!("表结构读取完成"));
    let design = DesignPlan { engine: Engine::Mysql, database: database.to_owned(), tables, assumptions: vec![], questions: vec![] };
    if serde_json::to_vec(&design)?.len() > PLAN_LIMIT {
        return Err(invalid(crate::i18n::tr!("导入的表结构超过 256 KiB")));
    }
    let mut warnings = Vec::new();
    if !reserved_names.is_empty() {
        warnings.push(crate::i18n::fmt!("{} 个视图或其他非基础表对象未纳入设计，其名称已保留", reserved_names.len()));
    }
    if !protected_tables.is_empty() {
        warnings.push(crate::i18n::fmt!("{} 张表包含草案不能完整表达的原生定义，修改这些表需手动审阅", protected_tables.len()));
    }
    Ok(ImportBaseline { session_id: session_id.to_owned(), design, protected_tables, reserved_names, warnings })
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::{mysql::MySqlConnectOptions, Connection};

    #[tokio::test]
    #[ignore = "需要 DBFOLIO_TEST_DESIGN_MYSQL_PORT 和 DBFOLIO_TEST_DESIGN_MYSQL_PASSWORD 指向本机测试 MySQL"]
    async fn mysql_import_preserves_safe_metadata_and_protects_advanced_definitions() {
        let port = std::env::var("DBFOLIO_TEST_DESIGN_MYSQL_PORT").unwrap().parse().unwrap();
        let password = std::env::var("DBFOLIO_TEST_DESIGN_MYSQL_PASSWORD").unwrap();
        let mut conn = MySqlConnection::connect_with(&MySqlConnectOptions::new()
            .host("127.0.0.1").port(port).username("root").password(&password)).await.unwrap();
        let database = format!("dbfolio_import_test_{}", uuid::Uuid::new_v4().simple());
        sqlx::query(&format!("CREATE DATABASE `{database}` CHARACTER SET utf8mb4"))
            .execute(&mut conn).await.unwrap();
        let result: AppResult<ImportBaseline> = async {
            let ddl = format!(
                "CREATE TABLE `{database}`.customers (
                    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, email VARCHAR(180) NOT NULL,
                    updated TIMESTAMP(3) NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
                    PRIMARY KEY (id), UNIQUE KEY uq_customer_email (email)
                 ) ENGINE=InnoDB;
                 CREATE TABLE `{database}`.orders (
                    id BIGINT NOT NULL PRIMARY KEY, customer_id BIGINT UNSIGNED NULL,
                    CONSTRAINT fk_customer FOREIGN KEY (customer_id) REFERENCES `{database}`.customers (id) ON DELETE SET NULL
                 ) ENGINE=InnoDB;
                 CREATE TABLE `{database}`.codes (
                    code VARCHAR(24) NOT NULL, UNIQUE KEY uq_code (code)
                 ) ENGINE=InnoDB;
                 CREATE TABLE `{database}`.advanced (
                    a INT NOT NULL, b INT NOT NULL, code VARCHAR(24) NOT NULL,
                    total_value INT GENERATED ALWAYS AS (a + b) STORED,
                    PRIMARY KEY (b,a), KEY ix_code (code(8)) INVISIBLE,
                    CONSTRAINT chk_advanced CHECK (a > 0)
                 ) ENGINE=InnoDB;
                 CREATE VIEW `{database}`.current_orders AS SELECT id FROM `{database}`.orders;"
            );
            sqlx::raw_sql(&ddl).execute(&mut conn).await?;
            read_baseline(&mut conn, "local-test", &database).await
        }.await;
        sqlx::query(&format!("DROP DATABASE `{database}`")).execute(&mut conn).await.unwrap();

        let snapshot = result.unwrap();
        assert_eq!(snapshot.reserved_names, ["current_orders"]);
        assert_eq!(snapshot.protected_tables.keys().map(String::as_str).collect::<Vec<_>>(), ["advanced"]);
        let notes = &snapshot.protected_tables["advanced"];
        for reason in ["生成列", "主键顺序", "索引", "CHECK"] {
            assert!(notes.iter().any(|note| note.contains(reason)), "{reason}: {notes:?}");
        }
        let customers = snapshot.design.tables.iter().find(|table| table.table == "customers").unwrap();
        assert!(customers.columns[0].unsigned && customers.columns[0].auto_increment && customers.columns[0].primary_key);
        assert_eq!(customers.columns[2].default_mode, "timestamp");
        assert_eq!(customers.columns[2].on_update, "CURRENT_TIMESTAMP");
        let codes = snapshot.design.tables.iter().find(|table| table.table == "codes").unwrap();
        assert!(!codes.columns[0].primary_key);
        let orders = snapshot.design.tables.iter().find(|table| table.table == "orders").unwrap();
        assert_eq!(orders.foreign_keys[0].ref_table, "customers");
        assert_eq!(orders.foreign_keys[0].on_delete, "SET NULL");
    }
}
