use crate::error::{AppError, AppResult};
use crate::services::column_edit::ident;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IndexChoice {
    pub column: String,
    pub method: String,
    pub opclass_schema: String,
    pub opclass: String,
}

/// Match the actual column type OID to the operator classes owned by pgvector.
/// In particular, IVFFlat and HNSW need not offer the same distance measures.
pub async fn choices(
    pool: &sqlx::PgPool,
    schema: &str,
    table: &str,
) -> AppResult<Vec<IndexChoice>> {
    let rows: Vec<(String, String, String, String)> = sqlx::query_as(
        r#"SELECT a.attname::text, am.amname::text, ns.nspname::text, op.opcname::text
           FROM pg_catalog.pg_extension ext
           JOIN pg_catalog.pg_depend dep ON dep.refclassid='pg_catalog.pg_extension'::regclass
             AND dep.refobjid=ext.oid AND dep.classid='pg_catalog.pg_opclass'::regclass AND dep.deptype='e'
           JOIN pg_catalog.pg_opclass op ON op.oid=dep.objid
           JOIN pg_catalog.pg_am am ON am.oid=op.opcmethod
           JOIN pg_catalog.pg_namespace ns ON ns.oid=op.opcnamespace
           JOIN pg_catalog.pg_attribute a ON a.atttypid=op.opcintype
           JOIN pg_catalog.pg_class tab ON tab.oid=a.attrelid
           JOIN pg_catalog.pg_namespace ts ON ts.oid=tab.relnamespace
           WHERE ext.extname='vector' AND am.amname IN ('hnsw','ivfflat')
             AND ts.nspname=$1 AND tab.relname=$2 AND tab.relkind IN ('r','p')
             AND a.attnum>0 AND NOT a.attisdropped AND a.atttypmod>0
             AND pg_catalog.has_schema_privilege(ns.oid,'USAGE')
           ORDER BY am.amname, a.attnum, op.opcname"#,
    ).bind(schema).bind(table).fetch_all(pool).await?;
    Ok(rows
        .into_iter()
        .map(|(column, method, opclass_schema, opclass)| IndexChoice {
            column,
            method,
            opclass_schema,
            opclass,
        })
        .collect())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "method", rename_all = "lowercase", deny_unknown_fields)]
pub enum IndexParameters {
    Hnsw {
        m: u16,
        #[serde(rename = "efConstruction")]
        ef_construction: u16,
    },
    Ivfflat {
        lists: u16,
    },
}

pub fn render(
    schema: &str,
    table: &str,
    name: &str,
    choice: &IndexChoice,
    params: &IndexParameters,
    available: &[IndexChoice],
) -> AppResult<String> {
    if name.trim().is_empty() || name.contains('\0') {
        return Err(AppError::InvalidInput(crate::i18n::tr!("请填写有效的索引名").into()));
    }
    if !available.contains(choice) {
        return Err(AppError::InvalidInput(
            crate::i18n::tr!("当前字段没有所选的 pgvector 索引方法或操作符类，请重新打开索引窗口").into(),
        ));
    }
    let (method, options) = match params {
        IndexParameters::Hnsw { m, ef_construction } => {
            if !(2..=100).contains(m)
                || !(4..=1000).contains(ef_construction)
                || *ef_construction < 2 * m
            {
                return Err(AppError::InvalidInput(
                    crate::i18n::tr!("HNSW 的 m 范围为 2–100，ef_construction 范围为 4–1000 且须至少为 m 的两倍")
                        .into(),
                ));
            }
            (
                "hnsw",
                format!("m = {m}, ef_construction = {ef_construction}"),
            )
        }
        IndexParameters::Ivfflat { lists } => {
            if !(1..=32768).contains(lists) {
                return Err(AppError::InvalidInput(
                    crate::i18n::tr!("IVFFlat 的 lists 范围为 1–32768").into(),
                ));
            }
            ("ivfflat", format!("lists = {lists}"))
        }
    };
    if choice.method != method {
        return Err(AppError::InvalidInput(crate::i18n::tr!("参数与索引方法不匹配").into()));
    }
    Ok(format!(
        "CREATE INDEX {} ON {}.{} USING {method} ({} {}.{}) WITH ({options})",
        ident(name),
        ident(schema),
        ident(table),
        ident(&choice.column),
        ident(&choice.opclass_schema),
        ident(&choice.opclass)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vector_index_requires_matching_catalog_choice_and_parameters() {
        let choice = IndexChoice {
            column: "E".into(),
            method: "hnsw".into(),
            opclass_schema: "v.qa".into(),
            opclass: "vector_l2_ops".into(),
        };
        let available = std::slice::from_ref(&choice);
        let params = IndexParameters::Hnsw {
            m: 8,
            ef_construction: 32,
        };
        assert_eq!(
            render("schema", "T", "i\"x", &choice, &params, available).unwrap(),
            r#"CREATE INDEX "i""x" ON "schema"."T" USING hnsw ("E" "v.qa"."vector_l2_ops") WITH (m = 8, ef_construction = 32)"#
        );
        assert!(render("s", "t", "i", &choice, &params, &[]).is_err());
        assert!(render(
            "s",
            "t",
            "i",
            &choice,
            &IndexParameters::Hnsw {
                m: 50,
                ef_construction: 99
            },
            available
        )
        .is_err());
        assert!(render(
            "s",
            "t",
            "i",
            &choice,
            &IndexParameters::Ivfflat { lists: 1 },
            available
        )
        .is_err());
        let ivf = IndexChoice {
            method: "ivfflat".into(),
            ..choice
        };
        for lists in [0, 1, 32768, 32769] {
            assert_eq!(
                render(
                    "s",
                    "t",
                    "i",
                    &ivf,
                    &IndexParameters::Ivfflat { lists },
                    std::slice::from_ref(&ivf)
                )
                .is_ok(),
                (1..=32768).contains(&lists)
            );
        }
    }
}
