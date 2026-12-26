import { tr } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useMemo, useState } from "react";
import { Button, Menu, MenuTrigger, MenuPopover, MenuList, MenuItem, MenuDivider, makeStyles, tokens, useRestoreFocusTarget } from "@fluentui/react-components";
import {
  AddRegular, AppFolderRegular, ArrowDownloadRegular, ArrowExportRegular, ArrowResetRegular,
  ArrowSyncRegular, DataBarVerticalRegular, DatabaseRegular, FullScreenMaximizeRegular,
  HistoryRegular, InfoRegular, PanelLeftRegular, SearchRegular, SettingsRegular, SparkleRegular,
  TaskListSquareLtrRegular,
} from "@fluentui/react-icons";
import { supportsSqlTool } from "../features/mysql/sqlImportCapabilities";
import { supportsDataGeneration } from "../features/sessions/engine";
import { toggleFocusMode, useFocusMode } from "../stores/useFocusMode";
import { useSessionStore } from "../stores/useSessionStore";
import { useSettingsStore } from "../stores/useSettingsStore";
import { useShortcutStore } from "../stores/useShortcutStore";
import { useTabStore } from "../stores/useTabStore";
import { isMacDesktopApp } from "./platform";
import { MAC_SETTINGS_SHORTCUT } from "./shortcutModel";
import { isShortcutContextBlocked, isShortcutRecorder, useShortcutLabel } from "./shortcuts";
import { TitleBar } from "./TitleBar";
import { useNotify } from "./toast";

const useStyles = makeStyles({
  menu: { display: "flex", alignItems: "center", gap: "2px", paddingInline: "16px", flexShrink: 0 },
  trigger: { minWidth: "44px", height: "28px", paddingInline: "10px", fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightRegular },
});

interface AppMenuProps {
  onNewSession: () => void;
  onSync: () => void;
  onSettings: () => void;
}

export function AppMenuBar(props: AppMenuProps) {
  if (isMacDesktopApp()) return <AppMenu {...props} native />;
  return <TitleBar><AppMenu {...props} /></TitleBar>;
}

function getSqlMenuContext() {
  const sessions = useSessionStore.getState();
  const session = sessions.sessions.find(entry => entry.id === sessions.activeSessionId);
  const tabs = useTabStore.getState();
  const activeTab = tabs.tabs.find(tab => tab.id === tabs.activeId);
  const database = activeTab?.sessionId === session?.id ? activeTab?.database ?? "" : session?.database ?? "";
  return { session, tabs, activeTab, database };
}

function openSqlTool(mode: "import" | "objects") {
  const { session, tabs, database } = getSqlMenuContext();
  if (session && supportsSqlTool(session.engine, mode)) tabs.openMysqlTool(session.id, database, mode);
}

const emit = (name: string) => window.dispatchEvent(new Event(name));

export function AppMenu({ onNewSession, onSync, onSettings, native = false }: AppMenuProps & { native?: boolean }) {
  const settingsKey = useShortcutLabel("settings");
  const sidebarKey = useShortcutLabel("sidebar");
  const focusKey = useShortcutLabel("focus");
  const reopenKey = useShortcutLabel("reopen");
  const quickOpenKey = useShortcutLabel("quickOpen");
  const styles = useStyles();
  const aboutReturnFocus = useRestoreFocusTarget();
  const focus = useFocusMode(s => s.active);
  const collapsed = useSettingsStore(s => s.sidebarCollapsed);
  const canReopen = useTabStore(s => s.recentlyClosed.length > 0);
  const settingsShortcut = useShortcutStore(state => state.bindings.settings);
  const [recording, setRecording] = useState(false);
  const session = useSessionStore(s => s.sessions.find(entry => entry.id === s.activeSessionId));
  const canImport = !!session && supportsSqlTool(session.engine, "import");
  const canManageObjects = !!session && supportsSqlTool(session.engine, "objects");
  const canGenerate = !!session && supportsDataGeneration(session.engine);
  const notify = useNotify();
  const actions = useMemo(() => ({
    "new-session": () => onNewSession(),
    "import-sql": () => openSqlTool("import"),
    "manage-mysql-objects": () => openSqlTool("objects"),
    "export-sql": () => {
      const { session, tabs, activeTab, database } = getSqlMenuContext();
      tabs.openSqlExport(session?.engine === "mysql" ? {
        sessionId: session.id, database, tables: activeTab?.kind === "table" ? [activeTab.table] : [],
      } : {});
      emit("dw:show-workspace");
    },
    settings: onSettings,
    "toggle-sidebar": () => {
      if (useFocusMode.getState().active) {
        useFocusMode.setState({ active: false });
      } else {
        const settings = useSettingsStore.getState();
        void settings.setSidebarCollapsed(!settings.sidebarCollapsed).catch(error => notify.error(error));
      }
    },
    "toggle-focus": toggleFocusMode,
    "workspace-layouts": () => emit("dw:layouts"),
    "reopen-tab": () => emit("dw:reopen-tab"),
    sync: onSync,
    generation: () => emit("dw:generation"),
    analysis: () => emit("dw:analysis"),
    "database-design": () => emit("dw:database-design"),
    "quick-open": () => emit("dw:quick-open"),
    history: () => emit("dw:history"),
    tasks: () => emit("dw:tasks"),
    about: () => window.dispatchEvent(new CustomEvent("dw:about", { detail: { nativeMenu: native } })),
    updates: () => emit("dw:updates"),
    quit: () => void getCurrentWindow().close().catch(error => notify.error(error, tr("退出失败"))),
  }), [native, notify, onNewSession, onSettings, onSync]);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<string>("app-menu-action", ({ payload }) => {
      if (payload === "settings" && isShortcutContextBlocked(document.activeElement)) return;
      if (!disposed && Object.prototype.hasOwnProperty.call(actions, payload)) {
        actions[payload as keyof typeof actions]();
      }
    }).then(stop => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(error => {
      if (!disposed) notify.error(error, tr("接收系统菜单操作失败"));
    });
    return () => { disposed = true; unlisten?.(); };
  }, [actions, native, notify]);

  useEffect(() => {
    if (!native) return;
    const focusIn = (event: FocusEvent) => setRecording(isShortcutRecorder(event.target));
    const focusOut = (event: FocusEvent) => setRecording(isShortcutRecorder(event.relatedTarget));
    document.addEventListener("focusin", focusIn);
    document.addEventListener("focusout", focusOut);
    return () => {
      document.removeEventListener("focusin", focusIn);
      document.removeEventListener("focusout", focusOut);
    };
  }, [native]);

  useEffect(() => {
    if (!native) return;
    void invoke("sync_native_app_menu", {
      state: {
        canImport, canManageObjects, canGenerate, canReopen, sidebarCollapsed: collapsed, focusActive: focus,
        settingsShortcut: settingsShortcut === MAC_SETTINGS_SHORTCUT && !recording,
      },
    }).catch(error => notify.error(error, tr("同步系统菜单状态失败")));
  }, [canImport, canManageObjects, canGenerate, canReopen, collapsed, focus, native, notify, recording, settingsShortcut]);

  if (native) return null;
  return <nav className={styles.menu} aria-label={tr("应用菜单")}>
    <Menu><MenuTrigger disableButtonEnhancement><Button appearance="subtle" className={styles.trigger}>{tr("文件")}</Button></MenuTrigger>
      <MenuPopover><MenuList>
        <MenuItem icon={<AddRegular />} onClick={actions["new-session"]}>{tr("新建连接…")}</MenuItem>
        <MenuItem icon={<ArrowDownloadRegular />} disabled={!canImport} onClick={actions["import-sql"]}>{tr("导入 SQL 文件…")}</MenuItem>
        <MenuItem icon={<ArrowExportRegular />} onClick={actions["export-sql"]}>{tr("导出 SQL 文件…")}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<SettingsRegular />} secondaryContent={settingsKey} onClick={actions.settings}>{tr("首选项")}</MenuItem>
      </MenuList></MenuPopover>
    </Menu>
    <Menu><MenuTrigger disableButtonEnhancement><Button appearance="subtle" className={styles.trigger}>{tr("视图")}</Button></MenuTrigger>
      <MenuPopover><MenuList>
        <MenuItem icon={<PanelLeftRegular />} secondaryContent={sidebarKey} onClick={actions["toggle-sidebar"]}>{collapsed || focus ? tr("显示会话栏") : tr("收起会话栏")}</MenuItem>
        <MenuItem icon={<FullScreenMaximizeRegular />} secondaryContent={focusKey} onClick={actions["toggle-focus"]}>{focus ? tr("退出专注模式") : tr("进入专注模式")}</MenuItem>
        <MenuItem icon={<AppFolderRegular />} onClick={actions["workspace-layouts"]}>{tr("工作区布局…")}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<ArrowResetRegular />} secondaryContent={reopenKey} disabled={!canReopen} onClick={actions["reopen-tab"]}>{tr("重新打开关闭的页签")}</MenuItem>
      </MenuList></MenuPopover>
    </Menu>
    <Menu><MenuTrigger disableButtonEnhancement><Button appearance="subtle" className={styles.trigger}>{tr("工具")}</Button></MenuTrigger>
      <MenuPopover><MenuList aria-label={tr("工具")}>
        <MenuItem icon={<ArrowSyncRegular />} onClick={actions.sync}>{tr("数据同步…")}</MenuItem>
        <MenuItem icon={<AddRegular />} disabled={!canGenerate} onClick={actions.generation}>{tr("数据生成…")}</MenuItem>
        <MenuItem icon={<DatabaseRegular />} disabled={!canManageObjects} onClick={actions["manage-mysql-objects"]}>{tr("MySQL 数据库对象…")}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<DataBarVerticalRegular />} onClick={actions.analysis}>{tr("数据分析…")}</MenuItem>
        <MenuItem icon={<SparkleRegular />} onClick={actions["database-design"]}>{tr("AI 数据库设计")}</MenuItem>
        <MenuDivider />
        <MenuItem icon={<SearchRegular />} secondaryContent={quickOpenKey} onClick={actions["quick-open"]}>{tr("快速打开…")}</MenuItem>
        <MenuItem icon={<HistoryRegular />} onClick={actions.history}>{tr("历史中心")}</MenuItem>
        <MenuItem icon={<TaskListSquareLtrRegular />} onClick={actions.tasks}>{tr("任务中心")}</MenuItem>
      </MenuList></MenuPopover>
    </Menu>
    <Menu><MenuTrigger disableButtonEnhancement><Button {...aboutReturnFocus} appearance="subtle" className={styles.trigger}>{tr("帮助")}</Button></MenuTrigger>
      <MenuPopover><MenuList>
        <MenuItem icon={<InfoRegular />} onClick={actions.about}>{tr("关于 DBFolio")}</MenuItem>
        <MenuItem icon={<ArrowSyncRegular />} onClick={actions.updates}>{tr("检查更新…")}</MenuItem>
      </MenuList></MenuPopover>
    </Menu>
  </nav>;
}
