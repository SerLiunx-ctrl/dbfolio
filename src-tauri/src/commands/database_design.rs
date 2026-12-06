use tauri::State;

use crate::{
    error::AppResult,
    services::database_design::{self, DesignPlan, GenerateRequest, Preview, Trial},
    services::database_design_import::{self, ImportBaseline},
    services::database_design_migration::{self, MigrationPreview},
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
pub async fn database_design_trial(
    state: State<'_, AppState>,
    session_id: String,
    design: DesignPlan,
    task_id: Option<String>,
) -> AppResult<Trial> {
    state.tasks.scope(task_id, database_design::trial(&state, &session_id, &design)).await
}
