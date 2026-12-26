use super::{
    column_edit,
    create_table::{self, DraftColumn, DraftForeignKey, DraftIndex, TableDraft},
    database_design::{identifier, quote_mysql, validate_bounds, DesignPlan},
    database_design_import::ImportBaseline,
    ddl::TableOptions,
};
use crate::{error::{AppError, AppResult}, meta::Engine};
use serde::Serialize;
use sqlparser::dialect::MySqlDialect;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationPreview {
    pub changes: Vec<MigrationChange>,
    pub sql: Option<String>,
    pub statements: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationChange {
    pub kind: &'static str,
    pub table: String,
    pub object: Option<String>,
    pub status: ChangeStatus,
    pub description: String,
    pub before: Option<String>,
    pub after: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ChangeStatus {
    Ready,
    Manual,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Stage {
    Tables,
    Columns,
    Indexes,
    ForeignKeys,
}

#[derive(Default)]
struct Migration {
    changes: Vec<MigrationChange>,
    statements: Vec<(Stage, String)>,
}

struct ChangeInfo<'a> {
    kind: &'static str,
    table: &'a str,
    object: Option<&'a str>,
    before: Option<String>,
    after: Option<String>,
}

impl<'a> ChangeInfo<'a> {
    fn new(kind: &'static str, table: &'a str, object: Option<&'a str>) -> Self {
        Self { kind, table, object, before: None, after: None }
    }

    fn with_values(mut self, before: Option<String>, after: Option<String>) -> Self {
        self.before = before;
        self.after = after;
        self
    }

    fn item(self, status: ChangeStatus, description: String) -> MigrationChange {
        MigrationChange {
            kind: self.kind,
            table: self.table.to_owned(),
            object: self.object.map(str::to_owned),
            status,
            description,
            before: self.before,
            after: self.after,
        }
    }
}

impl Migration {
    fn manual(&mut self, change: ChangeInfo<'_>, description: impl Into<String>) {
        self.changes.push(change.item(ChangeStatus::Manual, description.into()));
    }

    fn checked(
        &mut self,
        change: ChangeInfo<'_>,
        stage: Stage,
        description: impl Into<String>,
        protection: Option<&[String]>,
        render: impl FnOnce() -> AppResult<String>,
    ) {
        if let Some(reasons) = protection {
            self.manual(change, crate::i18n::fmt!("表包含需保留的定义，请手动审阅：{}", reasons.join("、")));
            return;
        }
        match render() {
            Ok(sql) if !sql.contains(['\\', '\0']) => {
                self.changes.push(change.item(ChangeStatus::Ready, description.into()));
                self.statements.push((stage, sql));
            }
            Ok(_) => self.manual(change, crate::i18n::tr!("定义含反斜线或空字符，其含义可能随 MySQL 会话设置变化，请手动审阅")),
            Err(error) => self.manual(change, error.to_string()),
        }
    }

    fn finish(mut self) -> MigrationPreview {
        let has_manual = self.changes.iter().any(|change| change.status == ChangeStatus::Manual);
        let (sql, statements) = if self.statements.is_empty() || has_manual {
            (None, 0)
        } else {
            self.statements.sort_by_key(|(stage, _)| *stage);
            let statements = self.statements.into_iter().map(|(_, sql)| sql).collect::<Vec<_>>();
            let count = statements.len();
            let prefix = crate::i18n::tr!("-- DBFolio MySQL 结构迁移\n-- 执行前请核对导入后源库结构是否变化，并在开发环境验证数据和权限。\n-- MySQL 结构变更可能隐式提交。\n\n");
            (Some(format!("{prefix}{};\n", statements.join(";\n\n"))), count)
        };
        MigrationPreview { changes: self.changes, sql, statements }
    }
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidInput(message.into())
}

fn key(name: &str) -> String {
    name.to_lowercase()
}

fn by_name<'a, T>(values: &'a [T], name: impl Fn(&T) -> &str, kind: &str) -> AppResult<HashMap<String, &'a T>> {
    let mut entries = HashMap::with_capacity(values.len());
    for value in values {
        let name = name(value);
        if entries.insert(key(name), value).is_some() {
            return Err(invalid(crate::i18n::fmt!("{kind}名称重复：{name}", kind = kind, name = name)));
        }
    }
    Ok(entries)
}

fn in_scope(schema: Option<&str>, database: &str) -> bool {
    schema.is_none_or(|schema| schema.is_empty() || schema == database)
}

fn table_ref(database: &str, table: &str) -> String {
    format!("{}.{}", quote_mysql(database), quote_mysql(table))
}

fn parsed_column(column: &DraftColumn) -> AppResult<DraftColumn> {
    let mut checked = column.clone();
    checked.data_type = column_edit::data_type(&MySqlDialect {}, &column.data_type)?.to_string();
    Ok(checked)
}

pub(super) fn column_type(column: &DraftColumn) -> String {
    parsed_column(column).map(|column| column.data_type).unwrap_or_else(|_| column.data_type.trim().to_owned())
}

fn default_mode(column: &DraftColumn) -> &str {
    match column.default_mode.as_str() {
        "" | "none" => "none",
        "null" if column.nullable => "none",
        other => other,
    }
}

fn default_description(column: &DraftColumn) -> Option<String> {
    match default_mode(column) {
        "none" => None,
        "literal" => Some(quoted_string(&column.default_value)),
        "timestamp" => Some("CURRENT_TIMESTAMP".into()),
        mode => Some(mode.to_owned()),
    }
}

fn same_default(before: &DraftColumn, after: &DraftColumn) -> bool {
    default_mode(before) == default_mode(after)
        && (default_mode(before) != "literal" || before.default_value == after.default_value)
}

fn column_description(column: &DraftColumn) -> String {
    let mut parts = vec![column_type(column)];
    if column.unsigned { parts.push("UNSIGNED".into()); }
    parts.push(if column.nullable { "NULL" } else { "NOT NULL" }.into());
    if column.primary_key { parts.push("PRIMARY KEY".into()); }
    if column.auto_increment { parts.push("AUTO_INCREMENT".into()); }
    if let Some(value) = default_description(column) { parts.push(format!("DEFAULT {value}")); }
    if !column.on_update.is_empty() { parts.push(format!("ON UPDATE {}", column.on_update)); }
    if !column.comment.is_empty() { parts.push(format!("COMMENT {}", quoted_string(&column.comment))); }
    parts.join(" ")
}

fn same_column_definition(before: &DraftColumn, after: &DraftColumn) -> bool {
    before.name == after.name
        && column_type(before) == column_type(after)
        && before.nullable == after.nullable
        && before.primary_key == after.primary_key
        && before.auto_increment == after.auto_increment
        && before.unsigned == after.unsigned
        && before.on_update.eq_ignore_ascii_case(&after.on_update)
        && before.comment == after.comment
}

fn quoted_string(value: &str) -> String {
    format!("'{}'", value.replace('\\', "\\\\").replace('\'', "''"))
}

fn needs_special_index_or_default(column: &DraftColumn) -> bool {
    let definition = column_type(column);
    let base = definition.split('(').next().unwrap_or(&definition).trim().to_ascii_uppercase();
    base.ends_with("TEXT") || base.ends_with("BLOB")
        || matches!(base.as_str(), "JSON" | "GEOMETRY" | "POINT" | "LINESTRING" | "POLYGON" | "MULTIPOINT" | "MULTILINESTRING" | "MULTIPOLYGON" | "GEOMETRYCOLLECTION")
}

fn validate_literal_default(column: &DraftColumn) -> AppResult<()> {
    if column.default_mode == "literal" && needs_special_index_or_default(column) {
        return Err(invalid(crate::i18n::tr!("该字段类型的非空默认值需要表达式，暂请手动审阅")));
    }
    Ok(())
}

fn render_default(database: &str, table: &TableDraft, column: &DraftColumn) -> AppResult<String> {
    identifier(Engine::Mysql, crate::i18n::tr!("表"), &table.table)?;
    identifier(Engine::Mysql, crate::i18n::tr!("字段"), &column.name)?;
    if column.auto_increment {
        return Err(invalid(crate::i18n::tr!("自增字段的默认值需要手动审阅")));
    }
    validate_literal_default(column)?;
    let clause = match default_mode(column) {
        "none" => "DROP DEFAULT".into(),
        "literal" => format!("SET DEFAULT {}", quoted_string(&column.default_value)),
        "timestamp" => format!("SET DEFAULT {}", column_edit::current_timestamp(Engine::Mysql, &column.data_type)?),
        _ => return Err(invalid(crate::i18n::tr!("当前默认值定义需要手动审阅"))),
    };
    Ok(format!("ALTER TABLE {} ALTER COLUMN {} {clause}", table_ref(database, &table.table), quote_mysql(&column.name)))
}

fn add_column(database: &str, table: &TableDraft, offset: usize, column: &DraftColumn) -> AppResult<String> {
    identifier(Engine::Mysql, crate::i18n::tr!("表"), &table.table)?;
    identifier(Engine::Mysql, crate::i18n::tr!("字段"), &column.name)?;
    if column.primary_key || column.auto_increment {
        return Err(invalid(crate::i18n::tr!("已有表新增主键或自增字段需要手动审阅")));
    }
    if !column.nullable && !matches!(column.default_mode.as_str(), "literal" | "timestamp") {
        return Err(invalid(crate::i18n::tr!("向已有表新增非空字段时，请指定默认值或分阶段补齐已有行")));
    }
    validate_literal_default(column)?;
    let target = table_ref(database, &table.table);
    let column = parsed_column(column)?;
    let (definition, _) = create_table::render_column(Engine::Mysql, &target, &column, 0, false)?;
    let position = match offset.checked_sub(1) {
        Some(index) => {
            let after = &table.columns[index].name;
            identifier(Engine::Mysql, crate::i18n::tr!("字段"), after)?;
            format!("AFTER {}", quote_mysql(after))
        }
        None => "FIRST".into(),
    };
    Ok(format!("ALTER TABLE {target} ADD COLUMN {definition} {position}"))
}

fn compare_columns(
    migration: &mut Migration,
    before: &TableDraft,
    after: &TableDraft,
    database: &str,
    protection: Option<&[String]>,
) -> AppResult<()> {
    let old = by_name(&before.columns, |column| &column.name, crate::i18n::tr!("字段"))?;
    let new = by_name(&after.columns, |column| &column.name, crate::i18n::tr!("字段"))?;
    let old_order = before.columns.iter().filter(|column| new.contains_key(&key(&column.name))).map(|column| key(&column.name));
    let new_order = after.columns.iter().filter(|column| old.contains_key(&key(&column.name))).map(|column| key(&column.name));
    if !old_order.eq(new_order) {
        migration.manual(
            ChangeInfo::new("reorderColumns", &after.table, None).with_values(
                Some(before.columns.iter().map(|column| column.name.as_str()).collect::<Vec<_>>().join(", ")),
                Some(after.columns.iter().map(|column| column.name.as_str()).collect::<Vec<_>>().join(", ")),
            ),
            crate::i18n::tr!("已有字段的顺序发生变化，请手动审阅"),
        );
    }
    for column in &before.columns {
        if !new.contains_key(&key(&column.name)) {
            migration.manual(
                ChangeInfo::new("dropColumn", &after.table, Some(&column.name)).with_values(Some(column_description(column)), None),
                crate::i18n::tr!("候选缺少已有字段。删除会丢失已有值，也可能是重命名，请手动审阅"),
            );
        }
    }
    for (index, column) in after.columns.iter().enumerate() {
        match old.get(&key(&column.name)) {
            None => migration.checked(
                ChangeInfo::new("addColumn", &after.table, Some(&column.name)).with_values(None, Some(column_description(column))),
                Stage::Columns,
                if column.nullable { crate::i18n::tr!("新增字段") } else { crate::i18n::tr!("新增非空字段，执行时默认值会用于已有行") },
                protection,
                || add_column(database, after, index, column),
            ),
            Some(previous) if !same_column_definition(previous, column) => migration.manual(
                ChangeInfo::new("modifyColumn", &after.table, Some(&column.name)).with_values(
                    Some(format!("{} {}", previous.name, column_description(previous))),
                    Some(format!("{} {}", column.name, column_description(column))),
                ),
                crate::i18n::tr!("修改现有字段名称、类型或属性可能影响原有数据，请手动审阅"),
            ),
            Some(previous) if !same_default(previous, column) => migration.checked(
                ChangeInfo::new("changeColumnDefault", &after.table, Some(&column.name))
                    .with_values(default_description(previous), default_description(column)),
                Stage::Columns,
                crate::i18n::tr!("修改字段默认值，已有行保持原值"),
                protection,
                || render_default(database, after, column),
            ),
            _ => {}
        }
    }
    Ok(())
}

fn index_description(index: &DraftIndex) -> String {
    let columns = index.columns.iter().map(|column| {
        format!("{}{}", quote_mysql(&column.name), if column.desc { " DESC" } else { "" })
    }).collect::<Vec<_>>().join(", ");
    format!("{}INDEX {} ({columns})", if index.unique { "UNIQUE " } else { "" }, quote_mysql(&index.name))
}

fn valid_index(table: &TableDraft, index: &DraftIndex) -> AppResult<()> {
    identifier(Engine::Mysql, crate::i18n::tr!("表"), &table.table)?;
    identifier(Engine::Mysql, crate::i18n::tr!("索引"), &index.name)?;
    if index.name.eq_ignore_ascii_case("PRIMARY") || !(1..=16).contains(&index.columns.len()) {
        return Err(invalid(crate::i18n::tr!("索引名称不能使用 PRIMARY，索引需要 1 到 16 个字段")));
    }
    let mut names = HashSet::new();
    for part in &index.columns {
        identifier(Engine::Mysql, crate::i18n::tr!("字段"), &part.name)?;
        let column = table.columns.iter().find(|column| column.name == part.name)
            .filter(|_| names.insert(key(&part.name)))
            .ok_or_else(|| invalid(crate::i18n::tr!("索引引用了缺失或重复的字段")))?;
        if needs_special_index_or_default(column) {
            return Err(invalid(crate::i18n::tr!("该字段类型需要前缀索引或专用索引，请手动审阅")));
        }
    }
    Ok(())
}

fn compare_indexes(
    migration: &mut Migration,
    before: &TableDraft,
    after: &TableDraft,
    database: &str,
    protection: Option<&[String]>,
) -> AppResult<()> {
    let old = by_name(&before.indexes, |index| &index.name, crate::i18n::tr!("索引"))?;
    let new = by_name(&after.indexes, |index| &index.name, crate::i18n::tr!("索引"))?;
    for index in &before.indexes {
        if !new.contains_key(&key(&index.name)) {
            migration.manual(
                ChangeInfo::new("dropIndex", &after.table, Some(&index.name)).with_values(Some(index_description(index)), None),
                crate::i18n::tr!("候选缺少已有索引。删除可能影响约束或查询，请手动审阅"),
            );
        }
    }
    for index in &after.indexes {
        let clause = index_description(index);
        match old.get(&key(&index.name)).map(|index| index_description(index)) {
            None => migration.checked(
                ChangeInfo::new("addIndex", &after.table, Some(&index.name)).with_values(None, Some(clause.clone())),
                Stage::Indexes,
                if index.unique { crate::i18n::tr!("新增唯一索引，请先检查已有数据是否违反唯一性") } else { crate::i18n::tr!("新增索引") },
                protection,
                || {
                    valid_index(after, index)?;
                    Ok(format!("ALTER TABLE {} ADD {clause}", table_ref(database, &after.table)))
                },
            ),
            Some(previous) if previous != clause => migration.manual(
                ChangeInfo::new("modifyIndex", &after.table, Some(&index.name)).with_values(Some(previous), Some(clause)),
                crate::i18n::tr!("替换现有索引需要核对约束和查询影响，请手动审阅"),
            ),
            _ => {}
        }
    }
    Ok(())
}

fn fk_description(fk: &DraftForeignKey, database: &str) -> String {
    let columns = fk.columns.iter().map(|column| quote_mysql(column)).collect::<Vec<_>>().join(", ");
    let targets = fk.ref_columns.iter().map(|column| quote_mysql(column)).collect::<Vec<_>>().join(", ");
    let schema = fk.ref_schema.as_deref().filter(|schema| !schema.is_empty()).unwrap_or(database);
    format!(
        "{} ({columns}) → {} ({targets}) · ON DELETE {} · ON UPDATE {}",
        quote_mysql(&fk.name), table_ref(schema, &fk.ref_table),
        fk.on_delete.to_ascii_uppercase(), fk.on_update.to_ascii_uppercase(),
    )
}

fn fk_type(column: &DraftColumn) -> String {
    let definition = column_type(column);
    let base = definition.split('(').next().unwrap_or(&definition).trim();
    match base.to_ascii_uppercase().as_str() {
        "INTEGER" => "INT".to_owned(),
        "INT" | "TINYINT" | "SMALLINT" | "MEDIUMINT" | "BIGINT" => base.to_ascii_uppercase(),
        _ => definition,
    }
}

fn matching_fk_columns(source: &TableDraft, local: &DraftColumn, parent: &TableDraft, remote: &DraftColumn) -> bool {
    let local_type = fk_type(local);
    let target_type = fk_type(remote);
    if local_type != target_type || local.unsigned != remote.unsigned {
        return false;
    }
    let base = local_type.split('(').next().unwrap_or(&local_type).to_ascii_uppercase();
    if matches!(base.trim(), "CHAR" | "VARCHAR" | "ENUM" | "SET") {
        return source.options.collation.as_deref().zip(parent.options.collation.as_deref())
            .is_some_and(|(source, target)| source.eq_ignore_ascii_case(target));
    }
    true
}

fn is_innodb(table: &TableDraft) -> bool {
    table.options.engine.as_deref().is_none_or(|engine| engine.eq_ignore_ascii_case("InnoDB"))
}

fn require_unique_target(parent: &TableDraft, fk: &DraftForeignKey) -> AppResult<()> {
    let references = fk.ref_columns.iter().map(String::as_str);
    let primary = parent.columns.iter().filter(|column| column.primary_key).map(|column| column.name.as_str());
    let unique = parent.indexes.iter().filter(|index| index.unique).any(|index| {
        index.columns.iter().all(|column| !column.desc)
            && index.columns.iter().map(|column| column.name.as_str()).eq(references.clone())
    });
    if primary.eq(references) || unique {
        Ok(())
    } else {
        Err(invalid(crate::i18n::tr!("外键需要按实际顺序引用完整主键或普通唯一索引")))
    }
}

fn render_fk(
    database: &str,
    source: &TableDraft,
    parent: &TableDraft,
    fk: &DraftForeignKey,
) -> AppResult<String> {
    identifier(Engine::Mysql, crate::i18n::tr!("表"), &source.table)?;
    identifier(Engine::Mysql, crate::i18n::tr!("表"), &parent.table)?;
    identifier(Engine::Mysql, crate::i18n::tr!("外键"), &fk.name)?;
    if !is_innodb(source) || !is_innodb(parent) {
        return Err(invalid(crate::i18n::tr!("外键两端都需要 InnoDB 表")));
    }
    if fk.columns.is_empty() || fk.columns.len() != fk.ref_columns.len() {
        return Err(invalid(crate::i18n::tr!("外键两端的字段数量必须一致且至少选中一个字段")));
    }
    require_unique_target(parent, fk)?;
    for (local_name, target_name) in fk.columns.iter().zip(&fk.ref_columns) {
        identifier(Engine::Mysql, crate::i18n::tr!("字段"), local_name)?;
        identifier(Engine::Mysql, crate::i18n::tr!("字段"), target_name)?;
        let local = source.columns.iter().find(|column| &column.name == local_name);
        let remote = parent.columns.iter().find(|column| &column.name == target_name);
        if !local.zip(remote).is_some_and(|(local, remote)| matching_fk_columns(source, local, parent, remote)) {
            return Err(invalid(crate::i18n::tr!("外键两端的字段类型、无符号属性或字符排序规则无法确认兼容")));
        }
    }
    let mut table = prepared_table(source)?;
    let mut fk = fk.clone();
    fk.ref_schema = None;
    fk.on_delete = fk.on_delete.to_ascii_uppercase();
    fk.on_update = fk.on_update.to_ascii_uppercase();
    table.foreign_keys = vec![fk];
    let (_, mut foreign_keys) = create_table::render_statements(Engine::Mysql, database, &table, true)?;
    foreign_keys.pop().ok_or_else(|| invalid(crate::i18n::tr!("未生成外键定义")))
}

struct MigrationScope<'a> {
    database: &'a str,
    tables: HashMap<String, &'a TableDraft>,
    protected: &'a BTreeMap<String, Vec<String>>,
    foreign_names: HashMap<String, usize>,
}

impl MigrationScope<'_> {
    fn protection(&self, table: &str) -> Option<&[String]> {
        self.protected.get(table).map(Vec::as_slice)
    }

    fn add_fk(&self, migration: &mut Migration, table: &TableDraft, fk: &DraftForeignKey, existing_table: bool) {
        migration.checked(
            ChangeInfo::new("addForeignKey", &table.table, Some(&fk.name))
                .with_values(None, Some(fk_description(fk, self.database))),
            Stage::ForeignKeys,
            if existing_table { crate::i18n::tr!("新增外键，请先检查已有记录是否都符合引用约束") } else { crate::i18n::tr!("新增外键") },
            self.protection(&table.table),
            || {
                if self.foreign_names.get(&key(&fk.name)).copied().unwrap_or(0) > 1 {
                    return Err(invalid(crate::i18n::tr!("同一个 MySQL 数据库不能使用相同的外键名称")));
                }
                if !in_scope(fk.ref_schema.as_deref(), self.database) {
                    return Err(invalid(crate::i18n::tr!("跨库外键需要手动审阅")));
                }
                let parent = self.tables.get(&key(&fk.ref_table)).filter(|parent| parent.table == fk.ref_table)
                    .ok_or_else(|| invalid(crate::i18n::tr!("外键引用的表不存在，或表名大小写不一致")))?;
                if self.protection(&parent.table).is_some() {
                    return Err(invalid(crate::i18n::tr!("外键引用含有需保留定义的表，需手动核对引用约束")));
                }
                render_fk(self.database, table, parent, fk)
            },
        );
    }
}

fn compare_foreign_keys(
    migration: &mut Migration,
    before: &TableDraft,
    after: &TableDraft,
    scope: &MigrationScope<'_>,
) -> AppResult<()> {
    let old = by_name(&before.foreign_keys, |fk| &fk.name, crate::i18n::tr!("外键"))?;
    let new = by_name(&after.foreign_keys, |fk| &fk.name, crate::i18n::tr!("外键"))?;
    for fk in &before.foreign_keys {
        if !new.contains_key(&key(&fk.name)) {
            migration.manual(
                ChangeInfo::new("dropForeignKey", &after.table, Some(&fk.name)).with_values(Some(fk_description(fk, scope.database)), None),
                crate::i18n::tr!("候选缺少已有外键。删除会放宽引用约束，请手动审阅"),
            );
        }
    }
    for fk in &after.foreign_keys {
        let next = fk_description(fk, scope.database);
        match old.get(&key(&fk.name)) {
            None => scope.add_fk(migration, after, fk, true),
            Some(previous) if previous.name != fk.name || fk_description(previous, scope.database) != next => migration.manual(
                ChangeInfo::new("modifyForeignKey", &after.table, Some(&fk.name))
                    .with_values(Some(fk_description(previous, scope.database)), Some(next)),
                crate::i18n::tr!("替换已有外键需要核对现有数据和引用行为，请手动审阅"),
            ),
            _ => {}
        }
    }
    Ok(())
}

fn prepared_table(table: &TableDraft) -> AppResult<TableDraft> {
    let mut table = table.clone();
    table.columns = table.columns.iter().map(parsed_column).collect::<AppResult<_>>()?;
    table.options.engine.get_or_insert_with(|| "InnoDB".into());
    Ok(table)
}

fn new_table(migration: &mut Migration, table: &TableDraft, scope: &MigrationScope<'_>) -> AppResult<()> {
    by_name(&table.columns, |column| &column.name, crate::i18n::tr!("字段"))?;
    by_name(&table.indexes, |index| &index.name, crate::i18n::tr!("索引"))?;
    by_name(&table.foreign_keys, |fk| &fk.name, crate::i18n::tr!("外键"))?;
    let options = table_options(&table.options);
    let definition = table.columns.iter().map(|column| format!("{} {}", column.name, column_description(column)))
        .chain(table.indexes.iter().map(index_description))
        .chain(Some(options).filter(|options| !options.is_empty()))
        .collect::<Vec<_>>().join("\n");
    migration.checked(
        ChangeInfo::new("createTable", &table.table, None).with_values(None, Some(definition)),
        Stage::Tables,
        crate::i18n::fmt!("新建表，包含 {} 个字段、{} 个索引", table.columns.len(), table.indexes.len()),
        None,
        || {
            identifier(Engine::Mysql, crate::i18n::tr!("表"), &table.table)?;
            if !is_innodb(table) {
                return Err(invalid(crate::i18n::tr!("当前只为新建 InnoDB 表生成迁移 SQL")));
            }
            for index in &table.indexes {
                valid_index(table, index)?;
            }
            for column in &table.columns {
                identifier(Engine::Mysql, crate::i18n::tr!("字段"), &column.name)?;
                validate_literal_default(column)?;
            }
            let mut table = prepared_table(table)?;
            table.foreign_keys.clear();
            let (mut statements, _) = create_table::render_statements(Engine::Mysql, scope.database, &table, true)?;
            statements.pop().ok_or_else(|| invalid(crate::i18n::tr!("未生成建表定义")))
        },
    );
    for fk in &table.foreign_keys {
        scope.add_fk(migration, table, fk, false);
    }
    Ok(())
}

fn table_options(options: &TableOptions) -> String {
    let mut values = Vec::new();
    for (label, value) in [
        (crate::i18n::tr!("名称"), options.name.as_deref()),
        (crate::i18n::tr!("引擎"), options.engine.as_deref()),
        (crate::i18n::tr!("字符集"), options.charset.as_deref()),
        (crate::i18n::tr!("排序规则"), options.collation.as_deref()),
        (crate::i18n::tr!("行格式"), options.row_format.as_deref()),
        (crate::i18n::tr!("自增起始值"), options.auto_increment.as_deref()),
        (crate::i18n::tr!("注释"), options.comment.as_deref()),
    ] {
        if let Some(value) = value.filter(|value| !value.is_empty()) {
            values.push(format!("{label} {value}"));
        }
    }
    values.join(" · ")
}

fn same_table_options(before: &TableOptions, after: &TableOptions) -> bool {
    let same_name = |before: &Option<String>, after: &Option<String>| {
        before.as_deref().unwrap_or("").eq_ignore_ascii_case(after.as_deref().unwrap_or(""))
    };
    before.name == after.name
        && same_name(&before.engine, &after.engine)
        && same_name(&before.charset, &after.charset)
        && same_name(&before.collation, &after.collation)
        && same_name(&before.row_format, &after.row_format)
        && before.auto_increment == after.auto_increment
        && before.comment.as_deref().unwrap_or("") == after.comment.as_deref().unwrap_or("")
}

pub fn preview(baseline: &ImportBaseline, design: &DesignPlan) -> AppResult<MigrationPreview> {
    validate_bounds(&baseline.design)?;
    validate_bounds(design)?;
    if baseline.design.engine != Engine::Mysql || design.engine != Engine::Mysql {
        return Err(invalid(crate::i18n::tr!("当前迁移预览仅支持导入的 MySQL 设计")));
    }
    let database = baseline.design.database.as_str();
    identifier(Engine::Mysql, crate::i18n::tr!("数据库"), database)?;
    let mut migration = Migration::default();
    if design.database != database {
        migration.manual(
            ChangeInfo::new("changeDatabase", database, None).with_values(Some(database.to_owned()), Some(design.database.clone())),
            crate::i18n::tr!("目标库名称与导入基线不同，迁移范围必须保持为原库"),
        );
        return Ok(migration.finish());
    }
    let base_tables = by_name(&baseline.design.tables, |table| &table.table, crate::i18n::tr!("表"))?;
    let tables = by_name(&design.tables, |table| &table.table, crate::i18n::tr!("表"))?;
    let reserved = baseline.reserved_names.iter().map(|name| key(name)).collect::<HashSet<_>>();
    let mut foreign_names = HashMap::new();
    for fk in design.tables.iter().flat_map(|table| &table.foreign_keys) {
        *foreign_names.entry(key(&fk.name)).or_insert(0) += 1;
    }
    let scope = MigrationScope { database, tables, protected: &baseline.protected_tables, foreign_names };

    for base in &baseline.design.tables {
        if !scope.tables.contains_key(&key(&base.table)) {
            migration.manual(ChangeInfo::new("dropTable", &base.table, None), crate::i18n::tr!("候选缺少已有表。删除会丢失数据，也可能是重命名，请手动审阅"));
        }
    }
    for table in &design.tables {
        if !in_scope(table.schema.as_deref(), database) {
            migration.manual(ChangeInfo::new("changeTableScope", &table.table, None), crate::i18n::tr!("表所属数据库与导入基线不同，请手动审阅"));
            continue;
        }
        let name = key(&table.table);
        let Some(before) = base_tables.get(&name) else {
            if reserved.contains(&name) {
                migration.manual(ChangeInfo::new("createTable", &table.table, None), crate::i18n::tr!("对象名称与源库已有的视图或其他对象冲突"));
            } else {
                new_table(&mut migration, table, &scope)?;
            }
            continue;
        };
        if before.table != table.table {
            migration.manual(
                ChangeInfo::new("renameTable", &table.table, None).with_values(Some(before.table.clone()), Some(table.table.clone())),
                crate::i18n::tr!("已有表的名称大小写发生变化，请手动审阅"),
            );
        }
        if !same_table_options(&before.options, &table.options) {
            migration.manual(
                ChangeInfo::new("changeTableOptions", &table.table, None)
                    .with_values(Some(table_options(&before.options)), Some(table_options(&table.options))),
                crate::i18n::tr!("修改现有表属性需要核对存储引擎及字符设置，请手动审阅"),
            );
        }
        let protection = scope.protection(&before.table);
        compare_columns(&mut migration, before, table, database, protection)?;
        compare_indexes(&mut migration, before, table, database, protection)?;
        compare_foreign_keys(&mut migration, before, table, &scope)?;
    }
    Ok(migration.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn baseline() -> ImportBaseline {
        serde_json::from_value(json!({
            "sessionId": "local",
            "design": {"engine":"mysql", "database":"shop", "tables":[{
                "table":"customers", "columns":[
                    {"name":"id","dataType":"bigint","primaryKey":true,"nullable":false},
                    {"name":"name","dataType":"varchar(100)","primaryKey":false,"nullable":true,"defaultMode":"null"}
                ], "indexes":[], "foreignKeys":[], "options":{"engine":"InnoDB"}
            }]},
            "protectedTables": {}, "reservedNames": ["recent_customers"], "warnings": []
        })).unwrap()
    }

    #[test]
    fn migration_orders_ddl_and_preserves_existing_column_properties() {
        let base = baseline();
        let mut next = base.design.clone();
        let customers = &mut next.tables[0];
        customers.columns[0].data_type = "BIGINT".into();
        customers.columns[1].default_mode = "literal".into();
        customers.columns[1].default_value = "O'Reilly".into();
        customers.columns.insert(1, serde_json::from_value(json!({
            "name":"tenant", "dataType":"BIGINT", "primaryKey":false, "nullable":true
        })).unwrap());
        customers.indexes.push(serde_json::from_value(json!({
            "name":"ix_customer_tenant", "columns":[{"name":"tenant"}], "unique":false
        })).unwrap());
        next.tables.push(serde_json::from_value(json!({
            "table":"orders", "columns":[{"name":"customer_id", "dataType":"BIGINT", "primaryKey":false, "nullable":true}],
            "indexes":[], "foreignKeys":[{"name":"fk_customer", "columns":["customer_id"], "refTable":"customers",
                "refColumns":["id"], "onDelete":"CASCADE", "onUpdate":"RESTRICT"}], "options":{}
        })).unwrap());
        let result = preview(&base, &next).unwrap();
        assert_eq!(result.statements, 5);
        assert!(result.changes.iter().all(|change| change.status == ChangeStatus::Ready));
        let sql = result.sql.unwrap();
        let create = sql.find("CREATE TABLE `shop`.`orders`").unwrap();
        let add = sql.find("ADD COLUMN `tenant` BIGINT AFTER `id`").unwrap();
        let change = sql.find("ALTER COLUMN `name` SET DEFAULT 'O''Reilly'").unwrap();
        let index = sql.find("ADD INDEX `ix_customer_tenant` (`tenant`)").unwrap();
        let fk = sql.find("ADD CONSTRAINT `fk_customer` FOREIGN KEY").unwrap();
        assert!(create < add && add < change && change < index && index < fk);
        assert!(!sql.contains("MODIFY COLUMN") && !sql.contains("CREATE DATABASE"));
    }

    #[test]
    fn unknown_constraints_protect_only_the_tables_they_touch() {
        let mut base = baseline();
        base.protected_tables.insert("customers".into(), vec!["含生成字段".into()]);
        let mut odd = base.design.tables[0].clone();
        odd.table = " protected".into();
        base.protected_tables.insert(odd.table.clone(), vec!["名称包含前导空格".into()]);
        base.design.tables.push(odd);
        let mut next = base.design.clone();
        let mut separate = next.tables[0].clone();
        separate.table = "statistics".into();
        next.tables.push(separate);
        assert_eq!(preview(&base, &next).unwrap().statements, 1);

        next.tables[0].columns[1].default_mode = "literal".into();
        let result = preview(&base, &next).unwrap();
        assert_eq!(result.statements, 0);
        assert!(result.sql.is_none());
        assert!(result.changes.iter().any(|change| change.status == ChangeStatus::Manual && change.description.contains("生成字段")));
        assert!(result.changes.iter().any(|change| change.status == ChangeStatus::Ready));
    }

    #[test]
    fn invalid_and_destructive_changes_never_export_a_partial_script() {
        let base = baseline();
        let mut next = base.design.clone();
        next.tables[0].columns.pop();
        let mut separate = next.tables[0].clone();
        separate.table = "Recent_Customers".into();
        next.tables.push(separate);
        let result = preview(&base, &next).unwrap();
        assert_eq!(result.statements, 0);
        assert!(result.sql.is_none());
        assert_eq!(result.changes.len(), 2);
        assert!(result.changes.iter().all(|change| change.status == ChangeStatus::Manual));

        let mut next = base.design.clone();
        next.tables[0].columns[1].default_mode = "literal".into();
        next.tables[0].columns[1].default_value = "a\\b".into();
        assert!(preview(&base, &next).unwrap().sql.is_none());
    }
}
