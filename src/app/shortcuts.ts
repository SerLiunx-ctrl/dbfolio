import { useEffect, useRef } from "react";
import { useShortcutStore } from "../stores/useShortcutStore";
import { isMacDesktopApp } from "./platform";
import { displayShortcut, eventShortcut, MAC_SETTINGS_SHORTCUT, type ShortcutId } from "./shortcutModel";

type Handler = { id: ShortcutId; priority: number; run: (event: KeyboardEvent) => boolean | void };
const handlers = new Set<Handler>();
let installed = false;

export function isShortcutRecorder(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("[data-shortcut-recorder]");
}

export function isShortcutContextBlocked(target: EventTarget | null): boolean {
  return isShortcutRecorder(target)
    || Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]'))
      .some(dialog => dialog.getBoundingClientRect().width > 0);
}

function dispatch(event: KeyboardEvent) {
  if (event.isComposing || isShortcutContextBlocked(event.target)) return;
  const key = eventShortcut(event);
  if (!key) return;
  const { bindings } = useShortcutStore.getState();
  for (const handler of [...handlers].sort((a, b) => b.priority - a.priority)) {
    if (bindings[handler.id] !== key) continue;
    if (!event.repeat || handler.id === "zoomIn" || handler.id === "zoomOut") {
      if (handler.run(event) === false) continue;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
}

export function registerShortcut(id: ShortcutId, run: Handler["run"], priority = 0) {
  if (!installed) {
    window.addEventListener("keydown", dispatch, true);
    installed = true;
  }
  const entry = { id, run, priority };
  handlers.add(entry);
  return () => {
    handlers.delete(entry);
    if (!handlers.size) {
      window.removeEventListener("keydown", dispatch, true);
      installed = false;
    }
  };
}

export function useShortcut(id: ShortcutId, run: Handler["run"], enabled = true, priority = 0) {
  const latest = useRef({ run, enabled });
  latest.current = { run, enabled };
  useEffect(() => registerShortcut(id, event => latest.current.enabled ? latest.current.run(event) : false, priority), [id, priority]);
}

export function useShortcutLabel(id: ShortcutId) {
  return useShortcutStore(state => displayShortcut(state.bindings[id]));
}

export function useSettingsShortcut(run: Handler["run"]) {
  const settings = useShortcutStore(state => state.bindings.settings);
  useShortcut("settings", run, !isMacDesktopApp() || settings !== MAC_SETTINGS_SHORTCUT);
}

export function matchesShortcut(id: ShortcutId, event: KeyboardEvent | React.KeyboardEvent) {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return eventShortcut(native) === useShortcutStore.getState().bindings[id];
}
