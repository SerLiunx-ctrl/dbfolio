use serde::Deserialize;
use tauri::{
    menu::{Menu, MenuEvent, MenuItem, SubmenuBuilder, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID},
    App, AppHandle, Emitter, Manager, State, Wry,
};

pub(crate) struct NativeAppMenu {
    import: MenuItem<Wry>,
    manage_objects: MenuItem<Wry>,
    generation: MenuItem<Wry>,
    reopen: MenuItem<Wry>,
    sidebar: MenuItem<Wry>,
    focus: MenuItem<Wry>,
    settings: MenuItem<Wry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NativeMenuState {
    can_import: bool,
    can_manage_objects: bool,
    can_generate: bool,
    can_reopen: bool,
    sidebar_collapsed: bool,
    focus_active: bool,
    settings_shortcut: bool,
}

pub(crate) fn install(app: &App) -> tauri::Result<()> {
    let item = |id, text, enabled| MenuItem::with_id(app, id, text, enabled, None::<&str>);
    let menu = NativeAppMenu {
        import: item("import-sql", "导入 SQL 文件…", false)?,
        manage_objects: item("manage-mysql-objects", "MySQL 数据库对象…", false)?,
        generation: item("generation", "数据生成…", false)?,
        reopen: item("reopen-tab", "重新打开关闭的页签", false)?,
        sidebar: item("toggle-sidebar", "收起会话栏", true)?,
        focus: item("toggle-focus", "进入专注模式", true)?,
        settings: MenuItem::with_id(app, "settings", "首选项…", true, Some("Cmd+Comma"))?,
    };

    // 使用与窗口关闭相同的确认、任务检查和持久化流程。
    let quit = MenuItem::with_id(app, "quit", "退出 DBFolio", true, Some("Cmd+Q"))?;
    let application = SubmenuBuilder::new(app, "DBFolio")
        .text("about", "关于 DBFolio")
        .separator()
        .item(&menu.settings)
        .separator()
        .services_with_text("服务")
        .separator()
        .hide_with_text("隐藏 DBFolio")
        .hide_others_with_text("隐藏其他应用")
        .show_all_with_text("显示所有应用")
        .separator()
        .item(&quit)
        .build()?;
    let file = SubmenuBuilder::new(app, "文件")
        .text("new-session", "新建连接…")
        .item(&menu.import)
        .text("export-sql", "导出 SQL 文件…")
        .build()?;
    let edit = SubmenuBuilder::new(app, "编辑")
        .undo_with_text("撤销")
        .redo_with_text("重做")
        .separator()
        .cut_with_text("剪切")
        .copy_with_text("复制")
        .paste_with_text("粘贴")
        .select_all_with_text("全选")
        .build()?;
    let view = SubmenuBuilder::new(app, "视图")
        .item(&menu.sidebar)
        .item(&menu.focus)
        .text("workspace-layouts", "工作区布局…")
        .separator()
        .fullscreen_with_text("切换全屏")
        .build()?;
    let tools = SubmenuBuilder::new(app, "工具")
        .text("sync", "数据同步…")
        .item(&menu.generation)
        .item(&menu.manage_objects)
        .separator()
        .text("analysis", "数据分析…")
        .text("database-design", "AI 数据库设计")
        .separator()
        .text("quick-open", "快速打开…")
        .text("history", "历史中心")
        .text("tasks", "任务中心")
        .build()?;
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "窗口")
        .minimize_with_text("最小化")
        .maximize_with_text("缩放窗口")
        .close_window_with_text("关闭窗口")
        .separator()
        .item(&menu.reopen)
        .build()?;
    let help = SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "帮助")
        .text("updates", "检查更新…")
        .build()?;

    app.set_menu(Menu::with_items(
        app,
        &[&application, &file, &edit, &view, &tools, &window, &help],
    )?)?;
    app.manage(menu);
    Ok(())
}

pub(crate) fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    let action = event.id().as_ref();
    if matches!(
        action,
        "new-session"
            | "import-sql"
            | "manage-mysql-objects"
            | "export-sql"
            | "settings"
            | "toggle-sidebar"
            | "toggle-focus"
            | "workspace-layouts"
            | "reopen-tab"
            | "sync"
            | "generation"
            | "analysis"
            | "database-design"
            | "quick-open"
            | "history"
            | "tasks"
            | "about"
            | "updates"
            | "quit"
    ) {
        if let Err(error) = app.emit("app-menu-action", action) {
            tracing::warn!(%action, %error, "发送 macOS 菜单操作失败");
        }
    }
}

#[tauri::command]
pub(crate) fn sync_native_app_menu(
    menu: State<'_, NativeAppMenu>,
    state: NativeMenuState,
) -> tauri::Result<()> {
    menu.import.set_enabled(state.can_import)?;
    menu.manage_objects.set_enabled(state.can_manage_objects)?;
    menu.generation.set_enabled(state.can_generate)?;
    menu.reopen.set_enabled(state.can_reopen)?;
    menu.settings.set_accelerator(state.settings_shortcut.then_some("Cmd+Comma"))?;

    let sidebar_title = if state.sidebar_collapsed || state.focus_active {
        "显示会话栏"
    } else {
        "收起会话栏"
    };
    let focus_title = if state.focus_active {
        "退出专注模式"
    } else {
        "进入专注模式"
    };
    menu.sidebar.set_text(sidebar_title)?;
    menu.focus.set_text(focus_title)
}
