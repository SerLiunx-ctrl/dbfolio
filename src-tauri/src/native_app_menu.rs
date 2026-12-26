use serde::Deserialize;
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuEvent, MenuItem, SubmenuBuilder, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID},
    AppHandle, Emitter, Manager, State, Wry,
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

pub(crate) fn install(app: &AppHandle) -> tauri::Result<()> {
    let item = |id, text, enabled| MenuItem::with_id(app, id, text, enabled, None::<&str>);
    let menu = NativeAppMenu {
        import: item("import-sql", crate::i18n::tr!("导入 SQL 文件…"), false)?,
        manage_objects: item("manage-mysql-objects", crate::i18n::tr!("MySQL 数据库对象…"), false)?,
        generation: item("generation", crate::i18n::tr!("数据生成…"), false)?,
        reopen: item("reopen-tab", crate::i18n::tr!("重新打开关闭的页签"), false)?,
        sidebar: item("toggle-sidebar", crate::i18n::tr!("收起会话栏"), true)?,
        focus: item("toggle-focus", crate::i18n::tr!("进入专注模式"), true)?,
        settings: MenuItem::with_id(app, "settings", crate::i18n::tr!("首选项…"), true, Some("Cmd+Comma"))?,
    };

    // 使用与窗口关闭相同的确认、任务检查和持久化流程。
    let quit = MenuItem::with_id(app, "quit", crate::i18n::tr!("退出 DBFolio"), true, Some("Cmd+Q"))?;
    let application = SubmenuBuilder::new(app, "DBFolio")
        .text("about", crate::i18n::tr!("关于 DBFolio"))
        .separator()
        .item(&menu.settings)
        .separator()
        .services_with_text(crate::i18n::tr!("服务"))
        .separator()
        .hide_with_text(crate::i18n::tr!("隐藏 DBFolio"))
        .hide_others_with_text(crate::i18n::tr!("隐藏其他应用"))
        .show_all_with_text(crate::i18n::tr!("显示所有应用"))
        .separator()
        .item(&quit)
        .build()?;
    let file = SubmenuBuilder::new(app, crate::i18n::tr!("文件"))
        .text("new-session", crate::i18n::tr!("新建连接…"))
        .item(&menu.import)
        .text("export-sql", crate::i18n::tr!("导出 SQL 文件…"))
        .build()?;
    let edit = SubmenuBuilder::new(app, crate::i18n::tr!("编辑"))
        .undo_with_text(crate::i18n::tr!("撤销"))
        .redo_with_text(crate::i18n::tr!("重做"))
        .separator()
        .cut_with_text(crate::i18n::tr!("剪切"))
        .copy_with_text(crate::i18n::tr!("复制"))
        .paste_with_text(crate::i18n::tr!("粘贴"))
        .select_all_with_text(crate::i18n::tr!("全选"))
        .build()?;
    let view = SubmenuBuilder::new(app, crate::i18n::tr!("视图"))
        .item(&menu.sidebar)
        .item(&menu.focus)
        .text("workspace-layouts", crate::i18n::tr!("工作区布局…"))
        .separator()
        .fullscreen_with_text(crate::i18n::tr!("切换全屏"))
        .build()?;
    let tools = SubmenuBuilder::new(app, crate::i18n::tr!("工具"))
        .text("sync", crate::i18n::tr!("数据同步…"))
        .item(&menu.generation)
        .item(&menu.manage_objects)
        .separator()
        .text("analysis", crate::i18n::tr!("数据分析…"))
        .text("database-design", crate::i18n::tr!("AI 数据库设计"))
        .separator()
        .text("quick-open", crate::i18n::tr!("快速打开…"))
        .text("history", crate::i18n::tr!("历史中心"))
        .text("tasks", crate::i18n::tr!("任务中心"))
        .build()?;
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, crate::i18n::tr!("窗口"))
        .minimize_with_text(crate::i18n::tr!("最小化"))
        .maximize_with_text(crate::i18n::tr!("缩放窗口"))
        .close_window_with_text(crate::i18n::tr!("关闭窗口"))
        .separator()
        .item(&menu.reopen)
        .build()?;
    let help = SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, crate::i18n::tr!("帮助"))
        .text("updates", crate::i18n::tr!("检查更新…"))
        .build()?;

    app.set_menu(Menu::with_items(
        app,
        &[&application, &file, &edit, &view, &tools, &window, &help],
    )?)?;
    if let Some(current) = app.try_state::<Mutex<NativeAppMenu>>() {
        *current.lock().unwrap_or_else(|e| e.into_inner()) = menu;
    } else {
        app.manage(Mutex::new(menu));
    }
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
    menu: State<'_, Mutex<NativeAppMenu>>,
    state: NativeMenuState,
) -> tauri::Result<()> {
    let menu = menu.lock().unwrap_or_else(|e| e.into_inner());
    menu.import.set_enabled(state.can_import)?;
    menu.manage_objects.set_enabled(state.can_manage_objects)?;
    menu.generation.set_enabled(state.can_generate)?;
    menu.reopen.set_enabled(state.can_reopen)?;
    menu.settings.set_accelerator(state.settings_shortcut.then_some("Cmd+Comma"))?;

    let sidebar_title = if state.sidebar_collapsed || state.focus_active {
        crate::i18n::tr!("显示会话栏")
    } else {
        crate::i18n::tr!("收起会话栏")
    };
    let focus_title = if state.focus_active {
        crate::i18n::tr!("退出专注模式")
    } else {
        crate::i18n::tr!("进入专注模式")
    };
    menu.sidebar.set_text(sidebar_title)?;
    menu.focus.set_text(focus_title)
}
