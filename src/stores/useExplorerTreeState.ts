import { create } from "zustand";
import { api } from "../ipc";

const SETTING = "explorer_tree_state_v1";

interface TreePosition {
  openItems: readonly string[];
  scrollTop: number;
}

export const EMPTY_TREE_ITEMS: readonly string[] = [];
export const useExplorerTreeState = create<{
  ready: boolean;
  positions: Record<string, TreePosition>;
}>(() => ({ ready: false, positions: {} }));

let loading: Promise<void> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let writeQueue = Promise.resolve();
let lastSaved = "{}";

export function loadExplorerTreeState() {
  if (!loading) loading = (async () => {
    try {
      const raw = await api.settingsGet(SETTING);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      const positions: [string, TreePosition][] = [];
      for (const [session, value] of Object.entries(parsed)) {
        if (!Array.isArray(value?.openItems) || typeof value.scrollTop !== "number" ||
            !Number.isFinite(value.scrollTop) || value.scrollTop < 0) continue;
        const openItems = [...new Set<string>(value.openItems.filter((item: unknown) =>
          typeof item === "string" && (item.startsWith("db:") || item.startsWith("schema:")),
        ))];
        positions.push([session, { openItems, scrollTop: value.scrollTop }]);
      }
      lastSaved = JSON.stringify(Object.fromEntries(positions));
      useExplorerTreeState.setState(state => ({
        positions: { ...Object.fromEntries(positions), ...state.positions },
      }));
    } finally {
      useExplorerTreeState.setState({ ready: true });
    }
  })();
  return loading;
}

export function flushExplorerTreeState() {
  clearTimeout(timer);
  const { ready, positions } = useExplorerTreeState.getState();
  if (!ready) return Promise.resolve();
  const value = JSON.stringify(positions);
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    if (value === lastSaved) return;
    await api.settingsSet(SETTING, value);
    lastSaved = value;
  });
  return writeQueue;
}

export function updateExplorerTreePosition(sessionId: string, update: Partial<TreePosition>) {
  const previous = useExplorerTreeState.getState().positions[sessionId] ??
    { openItems: EMPTY_TREE_ITEMS, scrollTop: 0 };
  const next = { ...previous, ...update };
  if (next.openItems === previous.openItems && next.scrollTop === previous.scrollTop) return;
  useExplorerTreeState.setState(state => ({ positions: { ...state.positions, [sessionId]: next } }));
  clearTimeout(timer);
  timer = setTimeout(() => { void flushExplorerTreeState().catch(() => {}); }, 350);
}
