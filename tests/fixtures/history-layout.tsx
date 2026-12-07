import { FluentProvider } from "@fluentui/react-components";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { HistoryCenter } from "../../src/features/query/HistoryCenter";
import type { HistoryEntry } from "../../src/ipc/types";
import { useSessionStore } from "../../src/stores/useSessionStore";
import { useSettingsStore } from "../../src/stores/useSettingsStore";
import { useAppTheme } from "../../src/theme";
import "../../src/styles.css";
import "../../src/compact.css";

const params = new URLSearchParams(location.search);
const themeMode = params.get("theme");
useSettingsStore.setState({
  themeMode: themeMode === "oled" || themeMode === "dark" ? themeMode : "light",
  density: params.get("density") === "comfortable" ? "comfortable" : "compact",
  interfaceStyle: "aurora",
  accent: "#158700",
  resolvedAccent: "#158700",
});
document.documentElement.style.setProperty("--dw-accent", "#158700");

useSessionStore.setState({
  sessions: [{ id: "demo-session", name: "示例会话", engine: "sqlite", readOnly: true, hasPassword: false, createdAt: "", updatedAt: "" }],
});

const entries: HistoryEntry[] = Array.from({ length: 105 }, (_, index) => ({
  id: index + 1,
  sessionId: "demo-session",
  database: "demo_db",
  sql: "SELECT " + (index + 1) + " AS demo_value",
  success: index % 5 !== 3,
  durationMs: 8 + index,
  executedAt: "2026-01-15T09:00:00Z",
}));

const fixture = window as Window & { __TAURI_INTERNALS__?: unknown };
fixture.__TAURI_INTERNALS__ = {
  invoke: async (command: string, args: { offset?: number } = {}) => {
    if (command === "settings_get") return null;
    if (command === "query_history_search") {
      const offset = args.offset ?? 0;
      return entries.slice(offset, offset + 101);
    }
    throw Error("Unexpected fixture IPC " + command);
  },
};

function HistoryLayoutFixture() {
  const { theme, dark } = useAppTheme();
  const [open, setOpen] = useState(true);
  return (
    <FluentProvider theme={theme} data-style="aurora" data-color-mode={dark ? "dark" : "light"} style={{ height: "100%" }}>
      <HistoryCenter open={open} onClose={() => setOpen(false)} />
    </FluentProvider>
  );
}

createRoot(document.getElementById("root")!).render(<HistoryLayoutFixture />);
