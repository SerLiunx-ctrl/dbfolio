import { tr } from "../i18n";
import { isMacDesktopApp } from "./platform";

export const SHORTCUTS = [
  { id: "save", label: tr("保存当前编辑内容"), scope: tr("编辑工作区"), key: "Ctrl+S" },
  { id: "execute", label: tr("执行 SQL / 查询 / 命令"), scope: tr("对应的查询输入区"), key: "Ctrl+Enter" },
  { id: "formatSql", label: tr("格式化 SQL"), scope: tr("SQL 编辑器"), key: "Ctrl+Shift+F" },
  { id: "findData", label: tr("查找已加载数据"), scope: tr("数据浏览网格"), key: "Ctrl+F" },
  { id: "quickOpen", label: tr("快速打开"), scope: tr("应用窗口"), key: "Ctrl+P" },
  { id: "focus", label: tr("切换专注模式"), scope: tr("应用窗口"), key: "Ctrl+Shift+J" },
  { id: "reopen", label: tr("重新打开关闭的页签"), scope: tr("应用窗口"), key: "Ctrl+Shift+T" },
  { id: "undoLocal", label: tr("撤销本地收藏、分组和布局操作"), scope: tr("应用窗口"), key: "Ctrl+Alt+Z" },
  { id: "settings", label: tr("打开首选项"), scope: tr("应用窗口"), key: "Ctrl+," },
  { id: "sidebar", label: tr("展开 / 收起侧栏"), scope: tr("应用窗口"), key: "Ctrl+B" },
  { id: "zoomIn", label: tr("放大"), scope: tr("ER 画布优先，其余为界面"), key: "Ctrl+=" },
  { id: "zoomOut", label: tr("缩小"), scope: tr("ER 画布优先，其余为界面"), key: "Ctrl+-" },
  { id: "zoomReset", label: tr("恢复 100%"), scope: tr("ER 画布优先，其余为界面"), key: "Ctrl+0" },
] as const;

export type ShortcutId = typeof SHORTCUTS[number]["id"];
export type Bindings = Record<ShortcutId, string>;
export type ShortcutPlatform = "macos" | "windows";
export const MAC_SETTINGS_SHORTCUT = "Cmd+,";

export const getShortcutPlatform = (): ShortcutPlatform => isMacDesktopApp() ? "macos" : "windows";

export function defaultBinding(key: string, platform = getShortcutPlatform()): string {
  return platform === "macos" ? key.replace(/^Ctrl\+/, "Cmd+") : key;
}

export function defaultBindings(platform = getShortcutPlatform()): Bindings {
  return Object.fromEntries(SHORTCUTS.map(shortcut => [shortcut.id, defaultBinding(shortcut.key, platform)])) as Bindings;
}

const MODIFIERS = ["Cmd", "Ctrl", "Alt", "Shift"];
const MAC_GLYPHS: Record<string, string> = {
  Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Cmd: "⌘",
  Enter: "↩", Backspace: "⌫", Delete: "⌦", Escape: "⎋", Tab: "⇥",
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
};

export function displayShortcut(key: string, platform = getShortcutPlatform()): string {
  if (!key) return tr("未设置");
  if (platform === "windows") return key.replace(/=$/, "+");
  const parts = key.split("+");
  const base = parts.pop() ?? "";
  const modifiers = ["Ctrl", "Alt", "Shift", "Cmd"].filter(modifier => parts.includes(modifier));
  return modifiers.map(modifier => MAC_GLYPHS[modifier]).join("") + (base === "=" ? "+" : MAC_GLYPHS[base] ?? base);
}

const BASE_KEY = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Enter|Tab|Space|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Escape|[=,./;\[\]\\-])$/;
const MODIFIER_KEYS = ["Control", "Alt", "Shift", "Meta", "AltGraph", "CapsLock", "Process", "Unidentified"];
const OPTION_CODES: Record<string, string> = {
  Equal: "=", Minus: "-", Comma: ",", Period: ".", Slash: "/", Semicolon: ";",
  BracketLeft: "[", BracketRight: "]", Backslash: "\\",
};
type ShortcutEvent = Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">
  & Partial<Pick<KeyboardEvent, "code" | "isComposing">>;

export function eventShortcut(event: ShortcutEvent, platform = getShortcutPlatform()): string | null {
  if (event.isComposing || (event.metaKey && platform !== "macos") || MODIFIER_KEYS.includes(event.key)) return null;
  const plus = event.key === "+";
  let key = plus ? "=" : event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  // Option can change a character or produce a dead key on Mac. Resolve the
  // physical key only in a command chord, where it cannot enter text.
  if (platform === "macos" && event.altKey && (event.metaKey || event.ctrlKey) && !BASE_KEY.test(key) && event.code) {
    key = /^(?:Key[A-Z]|Digit[0-9])$/.test(event.code) ? event.code.slice(-1) : OPTION_CODES[event.code] ?? key;
  }
  if (key === "Dead") return null;
  return [
    event.metaKey ? "Cmd" : "", event.ctrlKey ? "Ctrl" : "", event.altKey ? "Alt" : "",
    event.shiftKey && !plus ? "Shift" : "", key,
  ].filter(Boolean).join("+");
}

const WINDOWS_SYSTEM = new Set([
  "Alt+F4", "Alt+Escape", "Alt+Shift+Escape", "Alt+Tab", "Alt+Shift+Tab", "Alt+Space",
  "Ctrl+Escape", "Ctrl+Shift+Escape", "Ctrl+Alt+Delete", "Ctrl+Alt+Tab",
]);
const MAC_SYSTEM = new Set([
  "Cmd+Q", "Cmd+W", "Cmd+Shift+W", "Cmd+Shift+Q", "Cmd+Alt+Shift+Q",
  "Cmd+H", "Cmd+Alt+H", "Cmd+M", "Cmd+Alt+M", "Cmd+Tab", "Cmd+Shift+Tab",
  "Cmd+Space", "Cmd+Alt+Space", "Cmd+Alt+Escape", "Cmd+Ctrl+F", "Cmd+Ctrl+Q", "Cmd+Ctrl+Space",
  "Cmd+Shift+3", "Cmd+Shift+4", "Cmd+Shift+5", "Cmd+Shift+6",
  "Cmd+Ctrl+Shift+3", "Cmd+Ctrl+Shift+4", "Cmd+Ctrl+Shift+5",
  "Ctrl+ArrowLeft", "Ctrl+ArrowRight", "Ctrl+ArrowUp", "Ctrl+ArrowDown", "Ctrl+Space",
]);
const CTRL_EDITOR = new Set([
  "Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+Z", "Ctrl+Y", "Ctrl+A", "Ctrl+H", "Ctrl+K",
  "Ctrl+D", "Ctrl+L", "Ctrl+Space", "Ctrl+Shift+Space", "Ctrl+Shift+Z", "Ctrl+Insert",
  "Ctrl+Backspace", "Ctrl+Delete", "Ctrl+ArrowLeft", "Ctrl+ArrowRight", "Ctrl+Shift+ArrowLeft", "Ctrl+Shift+ArrowRight",
]);
const MAC_EDITOR = new Set([
  "Cmd+A", "Cmd+C", "Cmd+V", "Cmd+X", "Cmd+Z", "Cmd+Y", "Cmd+Shift+Z",
  "Cmd+Alt+V", "Cmd+Alt+Shift+V", "Cmd+Shift+V", "Cmd+Backspace", "Cmd+Delete",
  "Cmd+ArrowLeft", "Cmd+ArrowRight", "Cmd+ArrowUp", "Cmd+ArrowDown",
  "Cmd+Shift+ArrowLeft", "Cmd+Shift+ArrowRight", "Cmd+Shift+ArrowUp", "Cmd+Shift+ArrowDown",
]);

export function bindingError(key: string, id: ShortcutId, platform = getShortcutPlatform()): string {
  if (!key) return "";
  const parts = key.split("+");
  const base = parts.pop() ?? "";
  const mac = platform === "macos";
  if (mac && (MAC_SYSTEM.has(key) || (key === MAC_SETTINGS_SHORTCUT && id !== "settings")
    || key === "Cmd+`" || key === "Cmd+Shift+`")) {
    return tr("此组合由 macOS 或应用菜单保留，请选择其它按键");
  }
  const allowedModifiers = mac ? MODIFIERS : MODIFIERS.slice(1);
  const canonical = allowedModifiers.filter(modifier => parts.includes(modifier));
  const command = parts.includes("Ctrl") || (mac ? parts.includes("Cmd") : parts.includes("Alt"));
  if (parts.join("+") !== canonical.join("+") || (!command && !/^F(?:[1-9]|1[0-2])$/.test(base))) {
    return mac ? tr("请使用 Command / Control 组合或 F1～F12 功能键") : tr("请使用 Ctrl / Alt 组合或 F1～F12 功能键");
  }
  if (!BASE_KEY.test(base)) return tr("不支持此按键，请重新录入");
  if (!mac && WINDOWS_SYSTEM.has(key)) return tr("此组合由 Windows 保留，请选择其它按键");
  if (CTRL_EDITOR.has(key) || (mac && MAC_EDITOR.has(key))
    || (id !== "findData" && (key === "Ctrl+F" || (mac && key === "Cmd+F")))) {
    return tr("此组合保留给编辑器的文本操作");
  }
  return "";
}

export function bindingsErrors(bindings: Bindings, platform = getShortcutPlatform()): string[] {
  const used = new Map<string, string>();
  const errors: string[] = [];
  for (const { id, label } of SHORTCUTS) {
    const key = bindings[id];
    const error = bindingError(key, id, platform);
    if (error) errors.push(tr("{0}：{1}", label, error));
    if (!key) continue;
    if (used.has(key)) errors.push(tr("{0}与{1}使用相同按键 {2}", label, used.get(key), displayShortcut(key, platform)));
    used.set(key, label);
  }
  return errors;
}

export function parseBindings(raw: string | null, platform = getShortcutPlatform()): Bindings {
  const defaults = defaultBindings(platform);
  if (!raw) return defaults;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
    const result = { ...defaults };
    for (const { id } of SHORTCUTS) {
      if (typeof value[id] === "string") result[id] = value[id];
    }
    return bindingsErrors(result, platform).length ? defaults : result;
  } catch {
    return defaults;
  }
}

export function migrateLegacyMacBindings(raw: string | null): Bindings {
  const previous = parseBindings(raw, "windows");
  const result = defaultBindings("macos");
  for (const { id, key } of SHORTCUTS) {
    if (previous[id] !== key && !bindingError(previous[id], id, "macos")) result[id] = previous[id];
  }
  return result;
}
