use tauri::{utils::config::Config, Builder, Context, Wry};
use winreg::{
    enums::{HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_WOW64_64KEY},
    RegKey,
};

const FIRST_MICA_BUILD: u32 = 22_000;

fn windows_build_number() -> Option<u32> {
    let version = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags(
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            KEY_QUERY_VALUE | KEY_WOW64_64KEY,
        )
        .ok()?;
    let build: String = version.get_value("CurrentBuildNumber").ok()?;
    build.trim().parse().ok()
}

fn use_solid_main_window(config: &mut Config, windows_build: Option<u32>) -> bool {
    // Windows 11 开始支持 Mica。旧版本或无法确认系统版本时使用实色。
    if windows_build.is_some_and(|build| build >= FIRST_MICA_BUILD) {
        return false;
    }
    let Some(window) = config
        .app
        .windows
        .iter_mut()
        .find(|window| window.label == "main")
    else {
        return false;
    };
    window.transparent = false;
    window.window_effects = None;
    true
}

pub(crate) fn configure(
    mut context: Context<Wry>,
    builder: Builder<Wry>,
) -> (Context<Wry>, Builder<Wry>) {
    let build = windows_build_number();
    // 窗口和 WebView 创建前同时设置不透明配置和前端背景标记。
    let builder = if use_solid_main_window(context.config_mut(), build) {
        builder.append_invoke_initialization_script("window.__DBFOLIO_SOLID_WINDOW__ = true;")
    } else {
        builder
    };
    (context, builder)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_window_uses_mica_only_on_supported_windows() {
        for (build, solid) in [(Some(19_045), true), (None, true), (Some(22_000), false)] {
            let mut config: Config =
                serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
            assert_eq!(use_solid_main_window(&mut config, build), solid);
            let window = config
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .unwrap();
            assert_eq!(window.transparent, !solid);
            assert_eq!(window.window_effects.is_some(), !solid);
        }
    }
}
