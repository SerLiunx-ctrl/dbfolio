use super::{ColumnInfo, QueryContext, QueryOutcome};
use crate::error::{AppError, AppResult};
use crate::meta::value::DbValue;
use sqlx::postgres::{PgConnection, PgPool, PgRow, PgValueFormat};
use sqlx::{Column, Executor, Row, TypeInfo, ValueRef};

pub(super) async fn page(pool: &PgPool, sql: &str, ctx: &QueryContext) -> AppResult<QueryOutcome> {
    let mut conn = pool.acquire().await?;
    let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()").fetch_one(&mut *conn).await?;
    *ctx.conn_id.lock().await = Some(pid as u64);
    let outcome = read_page(&mut conn, sql).await;
    *ctx.conn_id.lock().await = None;
    outcome
}

async fn read_page(conn: &mut PgConnection, sql: &str) -> AppResult<QueryOutcome> {
    // Describe validates a single statement and supplies headers even on an empty page.
    let desc = conn.describe(sql).await?;
    let columns: Vec<_> = desc.columns.iter().map(|col| ColumnInfo {
        name: col.name().to_owned(),
        raw_type: col.type_info().name().to_owned(),
    }).collect();
    // Simple-query rows carry the server's text output for every type, including
    // installed extensions. The SELECT is executed once, with no grid preview limits.
    let records = conn.fetch_all(sql).await?;
    let mut rows = Vec::with_capacity(records.len());
    for record in records {
        if record.len() != columns.len() {
            return Err(AppError::Database(crate::i18n::tr!("导出期间结果列发生变化，请重新执行查询").into()));
        }
        let mut values = Vec::with_capacity(columns.len());
        for (index, column) in columns.iter().enumerate() {
            let value = export_value(&record, index, &column.raw_type).map_err(|e| {
                AppError::Database(crate::i18n::fmt!("无法完整导出列 {}（{}）：{e}", column.name, column.raw_type, e = e))
            })?;
            values.push(value);
        }
        rows.push(values);
    }
    Ok(QueryOutcome { columns, rows, ..Default::default() })
}

fn export_value(row: &PgRow, index: usize, data_type: &str) -> Result<DbValue, String> {
    let raw = row.try_get_raw(index).map_err(|e| e.to_string())?;
    if raw.is_null() {
        return Ok(DbValue::Null);
    }
    if raw.format() != PgValueFormat::Text {
        return Err(crate::i18n::tr!("服务器未返回文本表示").into());
    }
    let value = raw.as_str().map_err(|e| e.to_string())?;
    match data_type {
        "BOOL" => match value {
            "t" => Ok(DbValue::Bool(true)),
            "f" => Ok(DbValue::Bool(false)),
            _ => Err(crate::i18n::tr!("无效的布尔值").into()),
        },
        "INT2" | "INT4" | "INT8" => value.parse().map(DbValue::Int).map_err(|e: std::num::ParseIntError| e.to_string()),
        "FLOAT4" | "FLOAT8" => {
            let number = value.parse::<f64>().map_err(|e| e.to_string())?;
            Ok(if number.is_finite() { DbValue::Float(number) } else { DbValue::Text(value.into()) })
        }
        "BYTEA" if value.starts_with("\\x") => row.try_get::<Vec<u8>, _>(index).map(DbValue::Bytes).map_err(|e| e.to_string()),
        // Preserve the existing JSON representation for supported ordinary arrays.
        // PostgreSQL's native spelling also retains dimensions and NULL elements
        // when the UI array decoder cannot represent a value.
        "TEXT[]" | "VARCHAR[]" | "INT4[]" | "INT8[]" | "FLOAT8[]" | "BOOL[]" | "UUID[]"
            if value.starts_with('{') => match super::decode_cell(row, index, &super::VectorTypes::new()) {
                DbValue::Json(json) => Ok(DbValue::Json(json)),
                _ => Ok(DbValue::Text(value.into())),
            },
        _ => Ok(DbValue::Text(value.into())),
    }
}
