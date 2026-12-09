import { useState } from "react";
import { createRoot } from "react-dom/client";
import { FluentProvider, webLightTheme, webDarkTheme } from "@fluentui/react-components";
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { AppMenuBar } from "../../src/app/AppMenu";
import { WorkbenchHub } from "../../src/app/WorkbenchHub";
import { useSettingsShortcut } from "../../src/app/shortcuts";
import type { Engine, SessionRecord } from "../../src/ipc/types";
import { useSessionStore } from "../../src/stores/useSessionStore";
import { useShortcutStore } from "../../src/stores/useShortcutStore";
import { useTabStore } from "../../src/stores/useTabStore";

const calls: { command: string; args: unknown }[] = [];
const fixture = {
  calls,
  settingsCount: 0,
  newSessionArgs: [] as number[],
  updateRequested: false,
  toolActions: [] as string[],
  emitAction: (action: string) => emit("app-menu-action", action),
  selectEngine(engine: Engine) {
    const session: SessionRecord = {
      id: engine,
      name: "本机",
      engine,
      database: "sample",
      readOnly: false,
      hasPassword: false,
      createdAt: "",
      updatedAt: "",
    };
    useSessionStore.setState({ activeSessionId: session.id, sessions: [session] });
  },
  tabs: () => useTabStore.getState().tabs,
  closeActiveTab() {
    const tabs = useTabStore.getState();
    if (tabs.activeId) return tabs.close(tabs.activeId);
  },
  setSettingsShortcut(settings: string) {
    useShortcutStore.setState(state => ({ bindings: { ...state.bindings, settings } }));
  },
};

Object.assign(window, { menuFixture: fixture });
mockWindows("main");
mockIPC((command, args) => {
  calls.push({ command, args });
  return command === "plugin:window|is_maximized" ? false : null;
}, { shouldMockEvents: true });
window.addEventListener("dw:updates", () => { fixture.updateRequested = true; });
for (const action of ["generation", "analysis", "database-design", "quick-open", "history", "tasks"]) {
  window.addEventListener("dw:" + action, () => fixture.toolActions.push(action));
}

function Demo() {
  const [result, setResult] = useState("工作区");
  const dark = new URLSearchParams(location.search).has("dark");
  const openSettings = () => {
    fixture.settingsCount++;
    setResult("设置");
  };
  useSettingsShortcut(openSettings);
  return <FluentProvider theme={dark ? webDarkTheme : webLightTheme} style={{ height: "100vh" }}>
    <AppMenuBar
      onNewSession={(...args: unknown[]) => {
        fixture.newSessionArgs.push(args.length);
        setResult("新建连接");
      }}
      onSync={() => setResult("数据同步")}
      onSettings={openSettings}
    />
    <div style={{ display: "flex", borderTop: "1px solid #8883", height: "calc(100vh - 40px)" }}>
      <aside style={{ width: 220, padding: 14, borderRight: "1px solid #8883" }}>
        会话<div style={{ marginTop: 22 }}>本机 · MySQL</div>
      </aside>
      <main style={{ padding: 24 }}><h3>{result}</h3><WorkbenchHub />
        <input data-shortcut-recorder aria-label="快捷键录入区" />
      </main>
    </div>
  </FluentProvider>;
}

createRoot(document.getElementById("root")!).render(<Demo />);
