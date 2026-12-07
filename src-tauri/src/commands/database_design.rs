use tauri::State;

use crate::{
    error::AppResult,
    services::database_design::{self, DesignPlan, GenerateRequest, Preview, Trial},
    services::database_design_import::{self, ImportBaseline},
    services::database_design_migration::{self, MigrationPreview},
    services::database_design_selection::{self, CandidateReview},
    state::AppState,
};

#[tauri::command]
pub async fn database_design_generate(
    state: State<'_, AppState>,
    request: GenerateRequest,
    task_id: Option<String>,
) -> AppResult<DesignPlan> {
    state.tasks.scope(task_id, database_design::generate(&state, &request)).await
}

#[tauri::command]
pub async fn database_design_preview(design: DesignPlan) -> AppResult<Preview> {
    database_design::preview(&design)
}

#[tauri::command]
pub async fn database_design_import(
    state: State<'_, AppState>,
    session_id: String,
    database: String,
    task_id: Option<String>,
) -> AppResult<ImportBaseline> {
    state.tasks.scope(task_id, database_design_import::import(&state, &session_id, &database)).await
}

#[tauri::command]
pub fn database_design_migration(baseline: ImportBaseline, design: DesignPlan) -> AppResult<MigrationPreview> {
    database_design_migration::preview(&baseline, &design)
}

#[tauri::command]
pub fn database_design_candidate_review(baseline: ImportBaseline, draft: DesignPlan, candidate: DesignPlan) -> AppResult<CandidateReview> {
    database_design_selection::review(&baseline, &draft, &candidate)
}

#[tauri::command]
pub fn database_design_candidate_adopt(
    baseline: ImportBaseline,
    draft: DesignPlan,
    candidate: DesignPlan,
    selected_ids: Vec<String>,
) -> AppResult<DesignPlan> {
    database_design_selection::adopt(&baseline, &draft, &candidate, &selected_ids)
}

#[tauri::command]
pub fn database_design_migration_restore(
    baseline: ImportBaseline,
    draft: DesignPlan,
    kind: String,
    table: String,
    object: Option<String>,
) -> AppResult<DesignPlan> {
    database_design_selection::restore(&baseline, &draft, &kind, &table, object.as_deref())
}

#[tauri::command]
pub async fn database_design_trial(
    state: State<'_, AppState>,
    session_id: String,
    design: DesignPlan,
    task_id: Option<String>,
) -> AppResult<Trial> {
    state.tasks.scope(task_id, database_design::trial(&state, &session_id, &design)).await
}
