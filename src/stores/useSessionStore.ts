import { tr, appLanguage } from "../i18n";
import {useExplorerStore} from "./useExplorerStore";
import { childFolderKey, expandFolderKeys, folderIncludes, folderParent, renamedFolderKey } from "../features/sessions/sessionFolders";
import { connectionBridge } from "../ipc/connectionBridge";
import { rememberUndo } from "./useLocalUndo";
import { activeSessionTasks, errorText } from "./useTaskStore";
import { confirmEdits, useEditGuard } from "./useEditGuard";
import { create } from "zustand";
import { api } from "../ipc";
import type { ConnectionStatus, SessionInput, SessionRecord } from "../ipc/types";

import { runFolderOperation } from "./sessionFolderOperations";
import { useSettingsStore } from "./useSettingsStore";

const FOLDERS_KEY = "session_folders";
const PINS_KEY = "ui_pinned_sessions";
const RECENT_SESSIONS_KEY = "ui_recent_sessions";
let recentSessionsDirty = false;
let pendingRecentSessions = Promise.resolve();

export interface ConnectionPhase { state: "connecting" | "connected" | "disconnected"; error?: string; lost?: boolean }
const connecting = new Map<string, Promise<void>>();
const mutating = new Set<string>();
const checking = new Set<string>();
const busySession = (id: string) => activeSessionTasks(id).length > 0 || Object.values(useEditGuard.getState().entries).some(e => e.sessionId === id && e.busy?.());

interface SessionState {
  phases: Record<string, ConnectionPhase>;
  checkHealth: (id: string) => Promise<void>;
  sessions: SessionRecord[];
  statuses: Record<string, ConnectionStatus>;
  folders: string[];
  pinnedSessionIds: string[];
  recentSessionIds: string[];
  recordSessionUse: (id: string) => void;
  loading: boolean;
  activeSessionId: string | null;
  setActiveSession: (id: string | null) => void;
  load: () => Promise<void>;
  loadFolders: () => Promise<void>;
  createFolder: (name: string, parent?: string | null) => Promise<string>;
  deleteFolder: (name: string) => Promise<void>;
  renameFolder: (key: string, name: string) => Promise<string>;
  setSessionPinned: (id: string, pinned: boolean) => Promise<void>;
  moveToGroup: (id: string, group: string | null) => Promise<void>;
  duplicateSession: (sourceId:string,input:SessionInput)=>Promise<SessionRecord>;
  createSession: (input: SessionInput) => Promise<SessionRecord>;
  updateSession: (id: string, input: SessionInput) => Promise<SessionRecord>;
  deleteSession: (id: string) => Promise<void>;
  connect: (id: string) => Promise<void>;
  disconnect: (id: string) => Promise<void>;
}

function sortSessions(sessions: SessionRecord[]): SessionRecord[] {
  return [...sessions].sort((a, b) => a.name.localeCompare(b.name, appLanguage));
}

function readSessionIds(raw: string | null): string[] {
  try {
    const value: unknown = raw && JSON.parse(raw);
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))] : [];
  } catch {
    return [];
  }
}

async function persistRecentSessions(ids: string[]): Promise<void> {
  try {
    await api.settingsSet(RECENT_SESSIONS_KEY, JSON.stringify(ids));
    recentSessionsDirty = false;
  } catch {
    // Keep the current list and retry on the next use if local storage is unavailable.
    recentSessionsDirty = true;
  }
}

async function readFolderKeys(): Promise<string[]> {
  const raw = await api.settingsGet(FOLDERS_KEY);
  const value: unknown = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(value) || value.some(key => typeof key !== "string")) {
    throw Error(tr("会话文件夹设置格式无效"));
  }
  return value;
}

function knownFolders(folders: readonly string[], sessions: readonly SessionRecord[]): string[] {
  return expandFolderKeys([...folders, ...sessions.flatMap(session => session.groupName ? [session.groupName] : [])]);
}

export function flushRecentSessions(): Promise<void> {
  return pendingRecentSessions;
}

export const useSessionStore = create<SessionState>((set, get) => ({
  sessions: [],
  statuses: {},
  phases: {},
  folders: [],
  pinnedSessionIds: [],
  recentSessionIds: [],
  loading: false,
  activeSessionId: null,

  setActiveSession: (id) => set({ activeSessionId: id }),

  recordSessionUse: (id) => {
    pendingRecentSessions = runFolderOperation(async () => {
      const { sessions, recentSessionIds } = get();
      if (!sessions.some(session => session.id === id)) return;
      if (recentSessionIds[0] === id && !recentSessionsDirty) return;
      const next = [id, ...recentSessionIds.filter(value => value !== id)];
      if (recentSessionIds[0] !== id) set({ recentSessionIds: next });
      await persistRecentSessions(next);
    }).catch(() => {});
  },

  load: () => runFolderOperation(async () => {
    const initialStatuses = get().statuses;
    set({ loading: true });
    try {
      const [sessions, statuses, pins, recent] = await Promise.all([
        api.listSessions(),
        api.sessionStatuses(),
        api.settingsGet(PINS_KEY).then(readSessionIds).catch(() => get().pinnedSessionIds),
        recentSessionsDirty ? get().recentSessionIds
          : api.settingsGet(RECENT_SESSIONS_KEY).then(readSessionIds).catch(() => get().recentSessionIds),
      ]);
      const sessionIds = new Set(sessions.map(session => session.id));
      set({
        sessions,
        folders: knownFolders(get().folders, sessions),
        pinnedSessionIds: pins.filter(id => sessionIds.has(id)),
        recentSessionIds: recent.filter(id => sessionIds.has(id)),
        loading: false,
        statuses: get().statuses === initialStatuses && connecting.size === 0 && mutating.size === 0 ? Object.fromEntries(statuses.map((s) => {
          const previous = initialStatuses[s.sessionId];
          return [s.sessionId, previous?.serverVersion === s.serverVersion && previous?.connected === s.connected ? previous : s];
        })) : get().statuses,
      });
    } catch (error) {
      set({ loading: false });
      throw error;
    }
  }),

  loadFolders: () => runFolderOperation(async () => {
    const stored = await readFolderKeys();
    set({ folders: knownFolders(stored, get().sessions) });
  }),

  createFolder: (name, parent = null) => runFolderOperation(async () => {
    const trimmed = name.trim();
    if (!trimmed) throw Error(tr("请输入文件夹名称"));
    const stored = await readFolderKeys();
    const folders = knownFolders([...stored, ...get().folders], get().sessions);
    if (parent !== null && !folders.includes(parent)) throw Error(tr("上级文件夹已被删除"));
    const key = childFolderKey(parent, trimmed);
    const next = expandFolderKeys([...folders, key]);
    if (!stored.includes(key)) await api.settingsSet(FOLDERS_KEY, JSON.stringify(next));
    set({ folders: next });
    return key;
  }),

  deleteFolder: (key) => runFolderOperation(async () => {
    const folders = knownFolders(get().folders, get().sessions);
    if (!folders.includes(key)) return;
    const removed = new Set(folders.filter(folder => folderIncludes(key, folder)));
    const destination = folderParent(key);
    const remaining = await api.sessionDeleteFolders([...removed], destination);
    const sessions = get().sessions.map(session => (
      session.groupName && removed.has(session.groupName)
        ? { ...session, groupName: destination }
        : session
    ));
    set({ sessions, folders: knownFolders(remaining, sessions) });
  }),

  renameFolder: (key, name) => runFolderOperation(async () => {
    const trimmed = name.trim();
    if (!trimmed) throw Error(tr("请输入文件夹名称"));
    const folders = knownFolders(get().folders, get().sessions);
    if (!folders.includes(key)) throw Error(tr("该文件夹已被删除"));
    const destination = childFolderKey(folderParent(key), trimmed);
    if (destination === key) return key;
    if (folders.includes(destination)) throw Error(tr("同级文件夹已存在同名项"));

    const mapping = new Map(folders.filter(folder => folderIncludes(key, folder))
      .map(folder => [folder, renamedFolderKey(folder, key, destination)]));
    const [savedFolders, collapsedFolders] = await api.sessionRenameFolders(Object.fromEntries(mapping));
    const sessions = get().sessions.map(session => {
      const renamed = session.groupName ? mapping.get(session.groupName) : undefined;
      return renamed ? { ...session, groupName: renamed } : session;
    });
    set({ sessions, folders: knownFolders(savedFolders, sessions) });
    useSettingsStore.setState({ collapsedFolders });
    return destination;
  }),

  setSessionPinned: (id, pinned) => runFolderOperation(async () => {
    if (!get().sessions.some(session => session.id === id)) throw Error(tr("该会话已被删除"));
    const current = get().pinnedSessionIds;
    if (current.includes(id) === pinned) return;
    const next = pinned ? [...current, id] : current.filter(value => value !== id);
    await api.settingsSet(PINS_KEY, JSON.stringify(next));
    set({ pinnedSessionIds: next.filter(value => get().sessions.some(session => session.id === value)) });
  }),

  moveToGroup: (id, group) => runFolderOperation(async () => {
    const session = get().sessions.find(candidate => candidate.id === id);
    if (!session) throw Error(tr("该会话已被删除"));
    const previous = session.groupName ?? null;
    if (previous === group) return;
    if (group && !get().folders.includes(group)) throw Error(tr("目标文件夹已被删除"));
    await api.sessionSetGroup(id, group);
    set({ sessions: get().sessions.map(item => item.id === id ? { ...item, groupName: group } : item) });
    rememberUndo(tr("移动会话分组"), () => runFolderOperation(async () => {
      if (!get().sessions.some(item => item.id === id)) throw Error(tr("该会话已被删除，无法恢复分组"));
      if (previous && !get().folders.includes(previous)) throw Error(tr("原分组已被删除，请先恢复分组后重试"));
      await api.sessionSetGroup(id, previous);
      set({ sessions: get().sessions.map(item => item.id === id ? { ...item, groupName: previous } : item) });
    }));
  }),

  duplicateSession: (sourceId, input) => runFolderOperation(async () => {
    const record = await api.duplicateSession(sourceId, input);
    const sessions = sortSessions([...get().sessions, record]);
    set({ sessions, folders: knownFolders(get().folders, sessions) });
    return record;
  }),

  createSession: (input) => runFolderOperation(async () => {
    const record = await api.createSession(input);
    const sessions = sortSessions([...get().sessions, record]);
    set({ sessions, folders: knownFolders(get().folders, sessions) });
    return record;
  }),

  updateSession: async (id, input) => {
    if (connecting.has(id) || mutating.has(id) || busySession(id)) throw new Error(tr("请等待该会话的任务结束后修改连接"));
    if(!await confirmEdits(e=>e.sessionId===id))throw new Error(tr("已取消修改会话"));
    if (connecting.has(id) || mutating.has(id) || busySession(id)) throw new Error(tr("请等待该会话的操作结束"));
    mutating.add(id);
    try {
      return await runFolderOperation(async () => {
        const record = await api.updateSession(id, input);
        useExplorerStore.getState().clearSession(id);
        const statuses = { ...get().statuses };
        delete statuses[id];
        const sessions = get().sessions.map(session => session.id === id ? record : session);
        set({
          sessions,
          folders: knownFolders(get().folders, sessions),
          statuses,
          phases: { ...get().phases, [id]: { state: "disconnected" } },
        });
        return record;
      });
    } finally { mutating.delete(id); }
  },

  deleteSession: async (id) => {
    if (connecting.has(id) || mutating.has(id) || busySession(id)) throw new Error(tr("请等待该会话的任务结束后删除连接"));
    mutating.add(id);
    try {
      await runFolderOperation(async () => {
        await api.deleteSession(id);
        const state = get();
        const statuses = { ...state.statuses };
        delete statuses[id];
        const recentSessionIds = state.recentSessionIds.filter(value => value !== id);
        set({
          sessions: state.sessions.filter(session => session.id !== id),
          pinnedSessionIds: state.pinnedSessionIds.filter(value => value !== id),
          recentSessionIds,
          statuses,
          phases: { ...state.phases, [id]: { state: "disconnected" } },
          activeSessionId: state.activeSessionId === id ? null : state.activeSessionId,
        });
        if (recentSessionIds.length !== state.recentSessionIds.length) await persistRecentSessions(recentSessionIds);
      });
    } finally { mutating.delete(id); }
  },

  checkHealth: async (id) => {
    const previous = get().statuses[id];
    if (!previous || checking.has(id) || connecting.has(id) || mutating.has(id) || busySession(id)) return;
    checking.add(id);
    try {
      await api.sessionHealth(id);
    } catch (error) {
      // 忽略重连/主动断开之前发出的探测结果。
      if (get().statuses[id] === previous && !connecting.has(id)) {
        const statuses = { ...get().statuses }; delete statuses[id];
        set({ statuses, phases: { ...get().phases, [id]: { state: "disconnected", lost: true, error: errorText(error) } } });
      }
    } finally { checking.delete(id); }
  },
  connect: (id) => {
    const pending = connecting.get(id); if (pending) return pending;
    if (mutating.has(id)) return Promise.reject(new Error(tr("请等待该会话的操作结束")));
    if (get().statuses[id]) return Promise.resolve();
    if (busySession(id)) return Promise.reject(new Error(tr("请等待该会话的任务结束后重新连接")));
    const operation = Promise.resolve().then(async () => {
      try {
        const status = await api.connectSession(id);
        set({ statuses: { ...get().statuses, [id]: status }, phases: { ...get().phases, [id]: { state: "connected" } } });
        get().recordSessionUse(id);
      } catch (error) {
        const statuses = { ...get().statuses }; delete statuses[id];
        set({ statuses, phases: { ...get().phases, [id]: { state: "disconnected", lost: get().phases[id]?.lost, error: errorText(error) } } });
        throw error;
      } finally { connecting.delete(id); }
    });
    connecting.set(id, operation);
    set({ phases: { ...get().phases, [id]: { ...get().phases[id], state: "connecting", error: undefined } } });
    return operation;
  },

  disconnect: async (id) => {
    if (connecting.has(id) || mutating.has(id) || busySession(id)) throw new Error(tr("请等待连接或任务结束后断开"));
    mutating.add(id);
    try {
      await api.disconnectSession(id);
      const statuses = { ...get().statuses };
      delete statuses[id];
      set({ statuses, phases: { ...get().phases, [id]: { state: "disconnected" } } });
    } finally { mutating.delete(id); }
  },
}));

connectionBridge.isOffline = id => { const state=useSessionStore.getState(); return !state.statuses[id] && !!state.phases[id]; };
connectionBridge.onFailure = ids => { for (const id of ids) void useSessionStore.getState().checkHealth(id); };
