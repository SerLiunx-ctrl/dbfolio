use std::cell::{Cell, RefCell};
use std::sync::Mutex;

use objc2::rc::Retained;
use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplicationDidBecomeActiveNotification, NSColor, NSColorSpace, NSSystemColorsDidChangeNotification,
    NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceScreensDidSleepNotification,
    NSWorkspaceScreensDidWakeNotification, NSWorkspaceSessionDidBecomeActiveNotification,
    NSWorkspaceSessionDidResignActiveNotification, NSWorkspaceWillSleepNotification,
};
use objc2_foundation::{
    NSDistributedNotificationCenter, NSNotification, NSNotificationCenter, NSNotificationSuspensionBehavior,
    NSObject, NSString,
};
use tauri::{AppHandle, Emitter, Manager};

static SYSTEM_ACCENT: Mutex<Option<String>> = Mutex::new(None);

thread_local! {
    static OBSERVER: RefCell<Option<DesktopNotifications>> = const { RefCell::new(None) };
}

#[derive(Clone, Copy)]
enum ActivitySource {
    DeviceSleep = 1,
    DisplaySleep = 2,
    SessionInactive = 4,
    ScreenLocked = 8,
}

fn activity_reasons(current: u8, source: ActivitySource, inactive: bool) -> u8 {
    if inactive { current | source as u8 } else { current & !(source as u8) }
}

fn workspace_events() -> [(&'static NSString, ActivitySource, bool); 6] {
    // 这些 AppKit 符号是进程生命周期内有效的 NSNotificationName。
    unsafe {
        [
            (NSWorkspaceWillSleepNotification, ActivitySource::DeviceSleep, true),
            (NSWorkspaceDidWakeNotification, ActivitySource::DeviceSleep, false),
            (NSWorkspaceScreensDidSleepNotification, ActivitySource::DisplaySleep, true),
            (NSWorkspaceScreensDidWakeNotification, ActivitySource::DisplaySleep, false),
            (NSWorkspaceSessionDidResignActiveNotification, ActivitySource::SessionInactive, true),
            (NSWorkspaceSessionDidBecomeActiveNotification, ActivitySource::SessionInactive, false),
        ]
    }
}

struct ObserverState {
    app: AppHandle,
    inactive_reasons: Cell<u8>,
}

define_class!(
    // NSObject 不要求实现其他方法，通知的选择器与下方方法签名一致，在主线程调用。
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = ObserverState]
    struct DBFolioDesktopObserver;

    impl DBFolioDesktopObserver {
        #[unsafe(method(workspaceActivityChanged:))]
        fn workspace_activity_changed(&self, notification: &NSNotification) {
            let name = notification.name();
            let activity = workspace_events()
                .into_iter()
                .find(|(event, _, _)| *event == &*name);
            if let Some((_, source, inactive)) = activity {
                self.update_activity(source, inactive);
            }
        }

        #[unsafe(method(screenLocked:))]
        fn screen_locked(&self, _notification: &NSNotification) {
            self.update_activity(ActivitySource::ScreenLocked, true);
        }

        #[unsafe(method(screenUnlocked:))]
        fn screen_unlocked(&self, _notification: &NSNotification) {
            self.update_activity(ActivitySource::ScreenLocked, false);
        }

        #[unsafe(method(applicationActivated:))]
        fn application_activated(&self, _notification: &NSNotification) {
            // 分布式通知可能丢失，应用重新成为前台时解除过时的锁屏提示。
            self.update_activity(ActivitySource::ScreenLocked, false);
            self.refresh_accent();
        }

        #[unsafe(method(systemColorsChanged:))]
        fn system_colors_changed(&self, _notification: &NSNotification) {
            self.refresh_accent();
        }
    }
);

impl DBFolioDesktopObserver {
    fn new(app: &AppHandle, mtm: MainThreadMarker) -> Retained<Self> {
        let observer = Self::alloc(mtm).set_ivars(ObserverState {
            app: app.clone(),
            inactive_reasons: Cell::new(0),
        });
        // NSObject 的 init 保持已分配实例的类型。
        unsafe { msg_send![super(observer), init] }
    }

    fn update_activity(&self, source: ActivitySource, inactive: bool) {
        let reasons = activity_reasons(self.ivars().inactive_reasons.get(), source, inactive);
        self.ivars().inactive_reasons.set(reasons);
        let inactive = reasons != 0;
        if crate::ui_activity::set_inactive(inactive) {
            let _ = self.ivars().app.emit("dw:ui-activity", inactive);
        }
    }

    fn refresh_accent(&self) {
        let next = NSColor::controlAccentColor()
            .colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())
            .map(|color| {
                let component = |value: f64| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
                let red = component(color.redComponent());
                let green = component(color.greenComponent());
                let blue = component(color.blueComponent());
                format!("#{red:02x}{green:02x}{blue:02x}")
            });
        let Ok(mut cached) = SYSTEM_ACCENT.lock() else { return; };
        if *cached != next {
            cached.clone_from(&next);
            drop(cached);
            let _ = self.ivars().app.emit("dw:system-accent", next);
        }
    }
}

struct DesktopNotifications {
    workspace: Retained<NSNotificationCenter>,
    local: Retained<NSNotificationCenter>,
    distributed: Retained<NSDistributedNotificationCenter>,
    observer: Retained<DBFolioDesktopObserver>,
}

impl Drop for DesktopNotifications {
    fn drop(&mut self) {
        // 先注销，再释放各通知中心引用及被观察者。
        unsafe {
            self.workspace.removeObserver(&self.observer);
            self.local.removeObserver(&self.observer);
            self.distributed.removeObserver(&self.observer);
        }
    }
}

pub(crate) fn observe(app: &AppHandle) {
    let Some(mtm) = MainThreadMarker::new() else {
        tracing::warn!("无法在主线程以外注册 macOS 桌面通知");
        return;
    };

    let observer = DBFolioDesktopObserver::new(app, mtm);
    let workspace = NSWorkspace::sharedWorkspace().notificationCenter();
    let local = NSNotificationCenter::defaultCenter();
    let distributed = NSDistributedNotificationCenter::defaultCenter();
    // 选择器都接收一个 NSNotification，且观察对象保留到主窗口销毁。
    unsafe {
        for (name, _, _) in workspace_events() {
            workspace.addObserver_selector_name_object(
                &observer,
                sel!(workspaceActivityChanged:),
                Some(name),
                None,
            );
        }
        local.addObserver_selector_name_object(
            &observer,
            sel!(systemColorsChanged:),
            Some(NSSystemColorsDidChangeNotification),
            None,
        );
        local.addObserver_selector_name_object(
            &observer,
            sel!(applicationActivated:),
            Some(NSApplicationDidBecomeActiveNotification),
            None,
        );

        // 公开的 NSWorkspace 通知覆盖休眠及会话切换。以下锁屏通知仅用于调节界面活动，
        // macOS 没有公开这些名称，重要操作不依赖它们。
        for (name, selector) in [
            ("com.apple.screenIsLocked", sel!(screenLocked:)),
            ("com.apple.screenIsUnlocked", sel!(screenUnlocked:)),
        ] {
            distributed.addObserver_selector_name_object_suspensionBehavior(
                &observer,
                selector,
                Some(&NSString::from_str(name)),
                None,
                NSNotificationSuspensionBehavior::DeliverImmediately,
            );
        }
    }
    observer.refresh_accent();
    OBSERVER.with(|slot| {
        *slot.borrow_mut() = Some(DesktopNotifications { workspace, local, distributed, observer });
    });

    if let Some(window) = app.get_webview_window("main") {
        window.on_window_event(|event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                OBSERVER.with(|slot| slot.borrow_mut().take());
            }
        });
    }
}

pub(crate) fn system_accent_color() -> Option<String> {
    SYSTEM_ACCENT.lock().ok()?.clone()
}

#[cfg(test)]
mod tests {
    use super::{activity_reasons, ActivitySource};

    #[test]
    fn wake_does_not_clear_another_inactive_reason() {
        let asleep = activity_reasons(0, ActivitySource::DeviceSleep, true);
        let locked = activity_reasons(asleep, ActivitySource::ScreenLocked, true);
        let awake = activity_reasons(locked, ActivitySource::DeviceSleep, false);
        assert_eq!(awake, ActivitySource::ScreenLocked as u8);
        assert_eq!(activity_reasons(awake, ActivitySource::ScreenLocked, false), 0);
    }
}
