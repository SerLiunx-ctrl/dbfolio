use super::{
    create_table::{DraftColumn, DraftIndex, TableDraft},
    database_design::{validate_bounds, DesignPlan},
    database_design_import::ImportBaseline,
    database_design_migration::{self, column_type, ChangeStatus, MigrationChange},
};
use crate::{error::{AppError, AppResult}, meta::Engine};
use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateReview {
    pub changes: Vec<CandidateChange>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateChange {
    pub id: String,
    #[serde(flatten)]
    pub change: MigrationChange,
    pub depends_on: Vec<String>,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidInput(message.into())
}

fn change_id(kind: &str, table: &str, object: Option<&str>) -> String {
    serde_json::to_string(&(kind, table, object)).expect("change identifiers contain only strings")
}

fn id_of(change: &MigrationChange) -> String {
    change_id(change.kind, &change.table, change.object.as_deref())
}

fn require_draft_scope(baseline: &ImportBaseline, draft: &DesignPlan) -> AppResult<()> {
    validate_bounds(&baseline.design)?;
    validate_bounds(draft)?;
    if baseline.design.engine != Engine::Mysql
        || draft.engine != Engine::Mysql
        || baseline.design.database != draft.database
    {
        return Err(invalid(crate::i18n::tr!("草案必须属于导入的 MySQL 数据库")));
    }
    Ok(())
}

fn find_table<'a>(plan: &'a DesignPlan, name: &str) -> Option<&'a TableDraft> {
    plan.tables.iter().find(|table| table.table == name)
}

fn require_table<'a>(plan: &'a DesignPlan, name: &str) -> AppResult<&'a TableDraft> {
    find_table(plan, name).ok_or_else(|| invalid(crate::i18n::fmt!("未找到表「{name}」", name = name)))
}

fn require_table_mut<'a>(plan: &'a mut DesignPlan, name: &str) -> AppResult<&'a mut TableDraft> {
    plan.tables.iter_mut().find(|table| table.table == name)
        .ok_or_else(|| invalid(crate::i18n::fmt!("未找到草案中的表「{name}」", name = name)))
}

fn require_object(change: &MigrationChange) -> AppResult<&str> {
    change.object.as_deref().ok_or_else(|| invalid(crate::i18n::tr!("改动缺少对应的结构对象")))
}

fn column_position(table: &TableDraft, name: &str) -> AppResult<usize> {
    table.columns.iter().position(|column| column.name == name)
        .ok_or_else(|| invalid(crate::i18n::fmt!("未找到表「{}」的字段「{name}」", table.table, name = name)))
}

fn add_column_from(target: &mut TableDraft, source: &TableDraft, name: &str) -> AppResult<()> {
    let source_index = column_position(source, name)?;
    // Keep all existing columns in their current order. If an earlier candidate
    // column was skipped, use the closest preceding column still in the draft.
    let insert_at = source.columns[..source_index].iter().rev()
        .find_map(|column| target.columns.iter().position(|current| current.name == column.name))
        .map_or(0, |index| index + 1);
    target.columns.insert(insert_at, source.columns[source_index].clone());
    Ok(())
}

fn add_column_dependencies(
    before: Option<&TableDraft>,
    target: &TableDraft,
    columns: impl IntoIterator<Item = impl AsRef<str>>,
    dependencies: &mut Vec<String>,
) {
    let Some(before) = before else {
        dependencies.push(change_id("createTable", &target.table, None));
        return;
    };
    for name in columns {
        let name = name.as_ref();
        if !before.columns.iter().any(|column| column.name == name) {
            dependencies.push(change_id("addColumn", &target.table, Some(name)));
        }
    }
}

fn check_existing_key_columns(
    before: Option<&TableDraft>,
    target: &TableDraft,
    columns: impl IntoIterator<Item = impl AsRef<str>>,
) -> AppResult<()> {
    let Some(before) = before else { return Ok(()); };
    for name in columns {
        let name = name.as_ref();
        let previous = before.columns.iter().find(|column| column.name == name);
        let next = target.columns.iter().find(|column| column.name == name);
        if let Some((previous, next)) = previous.zip(next) {
            if previous.unsigned != next.unsigned || previous.nullable != next.nullable
                || column_type(previous) != column_type(next)
            {
                return Err(invalid(crate::i18n::fmt!("该约束依赖字段「{} / {name}」的类型或可空性修改，请手动审阅", target.table, name = name)));
            }
        }
    }
    Ok(())
}

fn foreign_key_options_changed(before: Option<&TableDraft>, after: &TableDraft) -> bool {
    before.is_some_and(|before| {
        let previous_engine = before.options.engine.as_deref().unwrap_or("InnoDB");
        let next_engine = after.options.engine.as_deref().unwrap_or("InnoDB");
        !previous_engine.eq_ignore_ascii_case(next_engine)
            || !before.options.collation.as_deref().unwrap_or("")
                .eq_ignore_ascii_case(after.options.collation.as_deref().unwrap_or(""))
    })
}

fn is_matching_unique(index: &DraftIndex, columns: &[String]) -> bool {
    index.unique && index.columns.iter().all(|column| !column.desc)
        && index.columns.iter().map(|column| &column.name).eq(columns)
}

fn has_primary(table: &TableDraft, columns: &[String]) -> bool {
    table.columns.iter().filter(|column| column.primary_key).map(|column| &column.name).eq(columns)
}

fn dependencies(change: &MigrationChange, draft: &DesignPlan, candidate: &DesignPlan) -> AppResult<Vec<String>> {
    let target = require_table(candidate, &change.table)?;
    let before = find_table(draft, &change.table);
    if before.is_none() && draft.tables.iter().any(|table| table.table.to_lowercase() == change.table.to_lowercase()) {
        return Err(invalid(crate::i18n::tr!("涉及表名大小写变化，请在表结构中手动核对")));
    }

    let mut dependencies = Vec::new();
    match change.kind {
        "addIndex" => {
            let name = require_object(change)?;
            let index = target.indexes.iter().find(|index| index.name == name)
                .ok_or_else(|| invalid(crate::i18n::tr!("未找到候选索引")))?;
            check_existing_key_columns(before, target, index.columns.iter().map(|column| &column.name))?;
            add_column_dependencies(before, target, index.columns.iter().map(|column| &column.name), &mut dependencies);
        }
        "addForeignKey" => {
            let name = require_object(change)?;
            let fk = target.foreign_keys.iter().find(|fk| fk.name == name)
                .ok_or_else(|| invalid(crate::i18n::tr!("未找到候选外键")))?;
            check_existing_key_columns(before, target, &fk.columns)?;
            add_column_dependencies(before, target, &fk.columns, &mut dependencies);
            let parent = require_table(candidate, &fk.ref_table)?;
            let prior_parent = find_table(draft, &parent.table);
            check_existing_key_columns(prior_parent, parent, &fk.ref_columns)?;
            if foreign_key_options_changed(before, target) || foreign_key_options_changed(prior_parent, parent) {
                return Err(invalid(crate::i18n::tr!("该外键依赖表的存储引擎或排序规则修改，请手动审阅")));
            }
            add_column_dependencies(prior_parent, parent, &fk.ref_columns, &mut dependencies);
            if let Some(prior_parent) = prior_parent {
                if !has_primary(prior_parent, &fk.ref_columns)
                    && !prior_parent.indexes.iter().any(|index| is_matching_unique(index, &fk.ref_columns))
                {
                    let index = parent.indexes.iter()
                        .filter(|index| is_matching_unique(index, &fk.ref_columns))
                        .filter(|index| !prior_parent.indexes.iter().any(|before| before.name.to_lowercase() == index.name.to_lowercase()))
                        .min_by_key(|index| &index.name)
                        .ok_or_else(|| invalid(crate::i18n::tr!("候选外键依赖需要人工处理的目标键定义")))?;
                    dependencies.push(change_id("addIndex", &parent.table, Some(&index.name)));
                }
            }
        }
        "createTable" | "addColumn" | "changeColumnDefault" => {}
        _ => return Err(invalid(crate::i18n::tr!("该类改动请在表结构中手动核对"))),
    }
    dependencies.sort_unstable();
    dependencies.dedup();
    Ok(dependencies)
}

fn review_with_basis(basis: &ImportBaseline, candidate: &DesignPlan) -> AppResult<CandidateReview> {
    let mut changes = database_design_migration::preview(basis, candidate)?.changes.into_iter()
        .map(|mut change| {
            let id = id_of(&change);
            let mut depends_on = Vec::new();
            if change.status == ChangeStatus::Ready {
                match dependencies(&change, &basis.design, candidate) {
                    Ok(dependencies) => depends_on = dependencies,
                    Err(error) => {
                        change.status = ChangeStatus::Manual;
                        change.description = error.to_string();
                    }
                }
            }
            CandidateChange { id, change, depends_on }
        }).collect::<Vec<_>>();
    let mut ready = changes.iter().filter(|item| item.change.status == ChangeStatus::Ready)
        .map(|item| item.id.clone()).collect::<HashSet<_>>();
    loop {
        let previous_count = ready.len();
        for item in &mut changes {
            if item.change.status == ChangeStatus::Ready && item.depends_on.iter().any(|id| !ready.contains(id)) {
                ready.remove(&item.id);
                item.change.status = ChangeStatus::Manual;
                item.change.description = crate::i18n::tr!("此改动依赖需要人工审阅的表、字段或索引").into();
            }
        }
        if ready.len() == previous_count {
            break;
        }
    }
    Ok(CandidateReview { changes })
}

fn candidate_basis(baseline: &ImportBaseline, draft: &DesignPlan) -> AppResult<ImportBaseline> {
    require_draft_scope(baseline, draft)?;
    let mut basis = baseline.clone();
    basis.design = draft.clone();
    Ok(basis)
}

pub fn review(baseline: &ImportBaseline, draft: &DesignPlan, candidate: &DesignPlan) -> AppResult<CandidateReview> {
    review_with_basis(&candidate_basis(baseline, draft)?, candidate)
}

fn apply_change(result: &mut DesignPlan, candidate: &DesignPlan, change: &MigrationChange) -> AppResult<()> {
    let source = require_table(candidate, &change.table)?;
    if change.kind == "createTable" {
        let mut table = source.clone();
        // The table includes its column and index definitions. Foreign keys have
        // separate choices because they may depend on other tables or indexes.
        table.foreign_keys.clear();
        result.tables.push(table);
        return Ok(());
    }

    let target = require_table_mut(result, &change.table)?;
    let name = require_object(change)?;
    match change.kind {
        "addColumn" => add_column_from(target, source, name)?,
        "changeColumnDefault" => {
            let next = &source.columns[column_position(source, name)?];
            let previous_index = column_position(target, name)?;
            let previous = &mut target.columns[previous_index];
            previous.default_mode.clone_from(&next.default_mode);
            previous.default_value.clone_from(&next.default_value);
        }
        "addIndex" => {
            let index = source.indexes.iter().find(|index| index.name == name)
                .ok_or_else(|| invalid(crate::i18n::tr!("未找到候选索引")))?;
            target.indexes.push(index.clone());
        }
        "addForeignKey" => {
            let key = source.foreign_keys.iter().find(|key| key.name == name)
                .ok_or_else(|| invalid(crate::i18n::tr!("未找到候选外键")))?;
            target.foreign_keys.push(key.clone());
        }
        _ => return Err(invalid(crate::i18n::tr!("该类改动请在表结构中手动核对"))),
    }
    Ok(())
}

pub fn adopt(
    baseline: &ImportBaseline,
    draft: &DesignPlan,
    candidate: &DesignPlan,
    selected_ids: &[String],
) -> AppResult<DesignPlan> {
    let selected = selected_ids.iter().map(String::as_str).collect::<HashSet<_>>();
    if selected.is_empty() || selected.len() != selected_ids.len() {
        return Err(invalid(crate::i18n::tr!("请选择至少一项可采用的改动，且每项仅选择一次")));
    }
    let basis = candidate_basis(baseline, draft)?;
    let review = review_with_basis(&basis, candidate)?;
    let changes = review.changes.iter().filter(|item| selected.contains(item.id.as_str())).collect::<Vec<_>>();
    if changes.len() != selected.len() {
        return Err(invalid(crate::i18n::tr!("候选改动已变化，请重新审阅")));
    }
    for item in &changes {
        if item.change.status == ChangeStatus::Manual {
            return Err(invalid(crate::i18n::tr!("所选内容含需人工审阅的改动")));
        }
        if item.depends_on.iter().any(|id| !selected.contains(id.as_str())) {
            return Err(invalid(crate::i18n::tr!("所选改动缺少依赖，请一并勾选关联表、字段或索引")));
        }
    }
    let mut result = draft.clone();
    for kind in ["createTable", "addColumn", "changeColumnDefault", "addIndex", "addForeignKey"] {
        for item in changes.iter().filter(|item| item.change.kind == kind) {
            apply_change(&mut result, candidate, &item.change)?;
        }
    }

    // Recheck the exact result of the chosen subset. Rendering against the
    // complete candidate alone cannot validate combinations with skipped edits.
    let applied = database_design_migration::preview(&basis, &result)?;
    if let Some(change) = applied.changes.iter().find(|change| change.status == ChangeStatus::Manual) {
        return Err(invalid(crate::i18n::fmt!("合并后「{}」仍需人工审阅：{}", change.table, change.description)));
    }
    if applied.changes.len() != selected.len()
        || applied.changes.iter().any(|change| !selected.contains(id_of(change).as_str()))
    {
        return Err(invalid(crate::i18n::tr!("合并结果与所选改动不一致，请重新审阅")));
    }
    Ok(result)
}

pub fn restore(
    baseline: &ImportBaseline,
    draft: &DesignPlan,
    kind: &str,
    table: &str,
    object: Option<&str>,
) -> AppResult<DesignPlan> {
    require_draft_scope(baseline, draft)?;
    let preview = database_design_migration::preview(baseline, draft)?;
    let change = preview.changes.iter().find(|change| {
        change.kind == kind && change.table == table && change.object.as_deref() == object
            && change.status == ChangeStatus::Manual
    }).ok_or_else(|| invalid(crate::i18n::tr!("此差异已变化，请重新计算迁移差异")))?;
    let original = require_table(&baseline.design, table)?;
    let mut result = draft.clone();
    let target = require_table_mut(&mut result, table)?;
    match change.kind {
        "dropColumn" => add_column_from(target, original, require_object(change)?)?,
        "modifyColumn" => {
            let name = require_object(change)?;
            let previous: &DraftColumn = &original.columns[column_position(original, name)?];
            let index = column_position(target, name)?;
            target.columns[index] = previous.clone();
        }
        "changeTableOptions" => target.options.clone_from(&original.options),
        _ => return Err(invalid(crate::i18n::tr!("该类改动请在表结构中手动恢复"))),
    }
    validate_bounds(&result)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn baseline() -> ImportBaseline {
        serde_json::from_value(json!({
            "sessionId": "local-test",
            "design": { "engine": "mysql", "database": "shipments_demo", "tables": [{
                "table": "orders", "columns": [
                    { "name": "id", "dataType": "BIGINT", "nullable": false, "primaryKey": true },
                    { "name": "legacy", "dataType": "VARCHAR(40)", "nullable": true, "primaryKey": false }
                ], "indexes": [], "foreignKeys": [], "options": {}
            }] },
            "protectedTables": {}, "reservedNames": [], "warnings": []
        })).unwrap()
    }

    fn nullable_column(name: &str, data_type: &str) -> DraftColumn {
        serde_json::from_value(json!({ "name": name, "dataType": data_type, "nullable": true, "primaryKey": false })).unwrap()
    }

    fn column_names(table: &TableDraft) -> Vec<&str> {
        table.columns.iter().map(|column| column.name.as_str()).collect()
    }

    #[test]
    fn selective_adoption_skips_deletion_and_preserves_existing_draft_edits() {
        let base = baseline();
        let mut draft = base.design.clone();
        draft.tables[0].columns.push(nullable_column("staff_note", "VARCHAR(100)"));
        draft.assumptions.push("人工记录".into());
        let mut candidate = draft.clone();
        candidate.tables[0].columns.remove(1);
        candidate.tables[0].columns.insert(1, nullable_column("delivery_note", "VARCHAR(120)"));
        candidate.assumptions = vec!["模型记录".into()];

        let review = review(&base, &draft, &candidate).unwrap();
        assert_eq!(review.changes.len(), 2);
        let deleted = review.changes.iter().find(|item| item.change.kind == "dropColumn").unwrap();
        assert_eq!(deleted.change.status, ChangeStatus::Manual);
        assert!(adopt(&base, &draft, &candidate, &[deleted.id.clone()]).is_err());
        let addition = review.changes.iter().find(|item| item.change.kind == "addColumn").unwrap();
        assert_eq!(addition.change.status, ChangeStatus::Ready);
        let adopted = adopt(&base, &draft, &candidate, &[addition.id.clone()]).unwrap();
        assert_eq!(column_names(&adopted.tables[0]), ["id", "delivery_note", "legacy", "staff_note"]);
        assert_eq!(adopted.assumptions, draft.assumptions);
        assert_eq!(column_names(&draft.tables[0]), ["id", "legacy", "staff_note"]);
        let migration = database_design_migration::preview(&base, &adopted).unwrap();
        let sql = migration.sql.unwrap();
        assert_eq!(migration.statements, 2);
        assert!(sql.contains("ADD COLUMN `delivery_note`"));
        assert!(sql.contains("ADD COLUMN `staff_note`"));
        assert!(!sql.contains("DROP"));
    }

    #[test]
    fn selected_foreign_key_requires_new_table_column_and_unique_index() {
        let base = baseline();
        let draft = base.design.clone();
        let mut candidate = draft.clone();
        candidate.tables[0].columns.push(nullable_column("dispatch_code", "BIGINT"));
        candidate.tables[0].indexes.push(serde_json::from_value(json!({
            "name": "ux_orders_dispatch_code", "unique": true, "columns": [{ "name": "dispatch_code" }]
        })).unwrap());
        candidate.tables.push(serde_json::from_value(json!({
            "table": "dispatches", "columns": [
                { "name": "code", "dataType": "BIGINT", "nullable": true, "primaryKey": false }
            ], "indexes": [], "foreignKeys": [{
                "name": "fk_dispatch_order", "columns": ["code"], "refTable": "orders", "refColumns": ["dispatch_code"],
                "onDelete": "RESTRICT", "onUpdate": "RESTRICT"
            }], "options": {}
        })).unwrap());

        let review = review(&base, &draft, &candidate).unwrap();
        let fk = review.changes.iter().find(|item| item.change.kind == "addForeignKey").unwrap();
        assert_eq!(fk.change.status, ChangeStatus::Ready);
        assert_eq!(fk.depends_on.len(), 3);
        assert!(adopt(&base, &draft, &candidate, &[fk.id.clone()]).is_err());
        let create_table = review.changes.iter().find(|item| item.change.kind == "createTable").unwrap();
        let only_table = adopt(&base, &draft, &candidate, &[create_table.id.clone()]).unwrap();
        assert!(only_table.tables[1].foreign_keys.is_empty());
        assert!(only_table.tables[0].indexes.is_empty());
        let ids = review.changes.into_iter().map(|change| change.id).collect::<Vec<_>>();
        let all = adopt(&base, &draft, &candidate, &ids).unwrap();
        let migration = database_design_migration::preview(&base, &all).unwrap();
        let sql = migration.sql.unwrap();
        assert_eq!(migration.statements, 4);
        assert!(sql.find("ADD UNIQUE INDEX").unwrap() < sql.find("ADD CONSTRAINT").unwrap());
    }

    #[test]
    fn constraints_requiring_unadoptable_field_types_are_marked_manual() {
        let mut base = baseline();
        base.design.tables[0].options.collation = Some("utf8mb4_bin".into());
        let draft = base.design.clone();
        let mut candidate = draft.clone();
        candidate.tables[0].columns[0].data_type = "VARCHAR(40)".into();
        candidate.tables[0].indexes.push(serde_json::from_value(json!({
            "name": "ix_text_id", "unique": false, "columns": [{ "name": "id" }]
        })).unwrap());
        candidate.tables.push(serde_json::from_value(json!({
            "table": "dispatches", "columns": [
                { "name": "order_id", "dataType": "VARCHAR(40)", "nullable": true, "primaryKey": false }
            ], "indexes": [], "foreignKeys": [{
                "name": "fk_dispatch_order", "columns": ["order_id"], "refTable": "orders", "refColumns": ["id"],
                "onDelete": "RESTRICT", "onUpdate": "RESTRICT"
            }], "options": { "collation": "utf8mb4_bin" }
        })).unwrap());

        let review = review(&base, &draft, &candidate).unwrap();
        for item in review.changes.iter().filter(|item| matches!(item.change.kind, "addIndex" | "addForeignKey")) {
            assert_eq!(item.change.status, ChangeStatus::Manual);
            assert!(item.change.description.contains("orders / id"));
        }
        let create = review.changes.iter().find(|item| item.change.kind == "createTable").unwrap();
        assert!(adopt(&base, &draft, &candidate, &[create.id.clone()]).is_ok());
    }

    #[test]
    fn restored_definition_keeps_independent_changes() {
        let base = baseline();
        let mut draft = base.design.clone();
        draft.tables[0].columns.remove(1);
        draft.tables[0].columns.push(nullable_column("delivery_note", "VARCHAR(120)"));
        assert!(database_design_migration::preview(&base, &draft).unwrap().sql.is_none());
        let restored = restore(&base, &draft, "dropColumn", "orders", Some("legacy")).unwrap();
        assert_eq!(column_names(&restored.tables[0]), ["id", "legacy", "delivery_note"]);
        let migration = database_design_migration::preview(&base, &restored).unwrap();
        assert_eq!(migration.statements, 1);
        assert!(migration.sql.unwrap().contains("ADD COLUMN `delivery_note`"));
        assert!(restore(&base, &restored, "dropColumn", "orders", Some("legacy")).is_err());
    }
}
