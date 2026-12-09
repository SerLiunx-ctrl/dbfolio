import { createRoot } from "react-dom/client";
import App from "../../src/App";
import { APP_RELEASE } from "../../src/app/releaseInfo";
import { folderKey } from "../../src/features/sessions/sessionFolders";
import type { ConnectionStatus, SessionInput, SessionRecord } from "../../src/ipc/types";
import { useSessionStore } from "../../src/stores/useSessionStore";
import { useTabStore } from "../../src/stores/useTabStore";
import { useSettingsStore, type InterfaceStyle, type ThemeMode } from "../../src/stores/useSettingsStore";
import "../../src/monaco";
import "../../src/styles.css";
import "../../src/compact.css";
import "../../src/motion.css";

const params = new URLSearchParams(location.search);
const sandboxKey = "dbfolio-fixture-connection-home.";
const parentFolder = folderKey(["项目"]);
const nestedFolder = folderKey(["项目", "报表"]);
const callLog: { command: string; args: Record<string, unknown> }[] = [];
let serial = 0;
let failAttempted = false;
let serverInfoMode: "normal" | "fail" | "delay" = "normal";
let finishDelayedInfo: (() => void) | undefined;

function session(id: string, name: string, options: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id, name, engine: "mysql", host: "example.test", port: 3306,
    createdAt: "", updatedAt: "", readOnly: false, hasPassword: false,
    ...options,
  };
}

const records = params.has("empty") ? [] : [
  session("pin-only", "长期固定", { groupName: parentFolder }),
  session("pin-recent", "固定且最近", { groupName: parentFolder, readOnly: true }),
  session("online", "报表实验库", { engine: "postgres", host: "reporting.example.test", port: 5432, groupName: nestedFolder }),
  ...[3, 4, 5, 6, 7, 8].map(index => session("recent-" + index, "实验会话 " + index)),
  session("retry", "待连接库", { host: "recovery.example.test" }),
];
if (params.has("overview")) {
  records.push(
    session("overview-queue", "测试队列", { engine: "rabbitmq", host: "mq.example.test", port: 15672, database: "testing", readOnly: true }),
    session("overview-mongo", "离线 Mongo 测试", { engine: "mongodb", host: "mongodb://fixture_user:fixture_password@mongo.example.test/?privateOption=fixture_token" }),
  );
}
const connected = new Map<string, ConnectionStatus>();
if (!params.has("empty")) {
  connected.set("online", { sessionId: "online", connected: true, serverVersion: "PostgreSQL 16" });
}

if (params.has("overview")) {
  connected.set("overview-queue", { sessionId: "overview-queue", connected: true, serverVersion: "RabbitMQ 4" });
}
const defaults: Record<string, string> = {
  ui_theme: params.get("theme") ?? "light",
  ui_zoom: params.get("zoom") ?? "1",
  ui_motion_mode: "off",
  session_folders: JSON.stringify([parentFolder, nestedFolder]),
  ui_pinned_sessions: JSON.stringify(["pin-only", "pin-recent"]),
  ui_recent_sessions: JSON.stringify([
    "stale-session", "pin-recent", "recent-3", "online", "recent-4",
    "recent-5", "recent-6", "recent-7", "recent-8", "pin-recent",
  ]),
  object_preferences_v1: JSON.stringify({ environments: { "pin-recent": "production", online: "testing" } }),
};

const fixture = window as Window & {
  __TAURI_INTERNALS__?: unknown;
  homeFixture?: unknown;
};
fixture.homeFixture = {
  calls: callLog,
  activeSession: () => useSessionStore.getState().activeSessionId,
  appearanceLoaded: () => useSettingsStore.getState().loaded,
  selectOverviewSession: (id: string) => useSessionStore.getState().setActiveSession(id),
  openOverviewQuery: () => useTabStore.getState().openQuery("online", "sandbox_db"),
  overviewInfoMode: (mode: typeof serverInfoMode) => { serverInfoMode = mode; },
  completeDelayedInfo: () => finishDelayedInfo?.(),
  async setAppearance(style: InterfaceStyle, mode: ThemeMode) {
    await useSettingsStore.getState().setInterfaceStyle(style);
    await useSettingsStore.getState().setThemeMode(mode);
  },
  savedRecent: () => JSON.parse(localStorage.getItem(sandboxKey + "ui_recent_sessions") ?? "[]"),
};
fixture.__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  transformCallback: () => ++serial,
  unregisterCallback: () => undefined,
  invoke: async (command: string, args: Record<string, unknown> = {}) => {
    callLog.push({ command, args });
    if (command === "session_list") return [...records];
    if (command === "session_statuses") return [...connected.values()];
    if (command === "session_create") {
      const input = args.input as SessionInput;
      const saved = session("new-session", input.name, {
        engine: input.engine, host: input.host, port: input.port, groupName: input.groupName, readOnly: input.readOnly,
      });
      records.push(saved);
      return saved;
    }
    if (command === "session_connect") {
      const id = String(args.id);
      if (id === "retry" && !failAttempted) {
        failAttempted = true;
        throw Error("模拟测试连接失败");
      }
      const status = { sessionId: id, connected: true, serverVersion: "fixture" };
      connected.set(id, status);
      return status;
    }
    if (command === "session_health") return;
    if (command === "meta_databases") return [{ name: "sandbox_db" }];
    if (command === "meta_server_info") {
      if (args.sessionId === "overview-queue") {
        return [{ section: "消息系统", key: "当前范围", value: "testing" }];
      }
      if (serverInfoMode === "fail") throw Error("模拟权限不足");
      if (serverInfoMode === "delay") {
        await new Promise<void>(resolve => { finishDelayedInfo = resolve; });
        return [{ section: "运行状态", key: "已失效读取", value: "旧会话内容" }];
      }
      return [
        { section: "连接", key: "当前连接数", value: "8" },
        { section: "性能", key: "事务提交数", value: "1038" },
      ];
    }
    if (command === "mq_catalog") return {
      engine: "rabbitmq", scopes: ["testing"], scope: "testing", objects: [],
      limited: false, clusters: [], capabilities: {},
    };
    if (command === "transaction_status") return null;
    if (command === "meta_tables") return [{ name: "demo_items", kind: "table" }];
    if (command === "settings_get") {
      const key = String(args.key);
      return localStorage.getItem(sandboxKey + key) ?? defaults[key] ?? null;
    }
    if (command === "settings_set") {
      localStorage.setItem(sandboxKey + String(args.key), String(args.value));
      return;
    }
    if (command === "settings_set_many") {
      for (const [key, value] of Object.entries(args.values as Record<string, string>)) {
        localStorage.setItem(sandboxKey + key, value);
      }
      return;
    }
    if (command === "ai_providers") return [];
    if (command === "query_history_list") return [];
    if (command.startsWith("task_") || command === "updater_ready") return null;
    if (command === "system_accent_color") return "#0078d4";
    if (command === "ui_inactive") return false;
    if (command === "sync_native_app_menu") return;
    if (command === "plugin:event|listen") return ++serial;
    if (command === "plugin:event|unlisten") return;
    if (command === "plugin:window|available_monitors") return [];
    if (command === "plugin:window|inner_size") return { width: 1440, height: 960 };
    if (command === "plugin:window|outer_position") return { x: 0, y: 0 };
    if (command.startsWith("plugin:window|is_")) return false;
    if (command.startsWith("plugin:window|")) return;
    if (command === "updater_status") {
      return {
        version: APP_RELEASE, distribution: "portable", readyVersion: null, logPath: "",
        preferences: { automatic: false, channel: "preview", proxy: null, lastCheck: 0 },
      };
    }
    throw Error("Unexpected fixture IPC " + command);
  },
};

createRoot(document.getElementById("root")!).render(<App />);
