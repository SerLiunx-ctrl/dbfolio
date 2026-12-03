import { create } from "zustand";
import { api } from "../ipc";
import { bindingsErrors, defaultBindings, getShortcutPlatform, migrateLegacyMacBindings, parseBindings, type Bindings } from "../app/shortcutModel";

const LEGACY_KEY = "ui_shortcuts_v1";
const MAC_KEY = "ui_shortcuts_macos_v2";
const platform = getShortcutPlatform();
const settingsKey = platform === "macos" ? MAC_KEY : LEGACY_KEY;
let loading: Promise<void> | null = null;

export const useShortcutStore = create<{ bindings: Bindings; loaded: boolean; load: () => Promise<void>; save: (value: Bindings) => Promise<void> }>((set, get) => ({
  bindings: defaultBindings(platform),
  loaded: false,
  load: () => {
    if (get().loaded) return Promise.resolve();
    return loading ??= (async () => {
      try {
        const raw = await api.settingsGet(settingsKey);
        const bindings = platform === "macos" && raw === null
          ? migrateLegacyMacBindings(await api.settingsGet(LEGACY_KEY))
          : parseBindings(raw, platform);
        if (!get().loaded) set({ bindings, loaded: true });
      } finally {
        loading = null;
      }
    })();
  },
  save: async value => {
    const errors = bindingsErrors(value, platform);
    if (errors.length) throw Error(errors[0]);
    await api.settingsSet(settingsKey, JSON.stringify(value));
    set({ bindings: { ...value }, loaded: true });
  },
}));
