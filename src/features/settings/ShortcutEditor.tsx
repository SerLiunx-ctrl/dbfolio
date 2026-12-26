import { tr } from "../../i18n";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button, Input } from "@fluentui/react-components";
import { ArrowResetRegular, DeleteRegular, SaveRegular } from "@fluentui/react-icons";
import {
  SHORTCUTS, bindingsErrors, defaultBinding, defaultBindings, displayShortcut, eventShortcut,
  getShortcutPlatform, type ShortcutId,
} from "../../app/shortcutModel";
import { useShortcut, useShortcutLabel } from "../../app/shortcuts";
import { useShortcutStore } from "../../stores/useShortcutStore";
import "./shortcuts.css";

export function ShortcutEditor() {
  const state = useShortcutStore();
  const [draft, setDraft] = useState(state.bindings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const platform = getShortcutPlatform();
  const mac = platform === "macos";

  useEffect(() => {
    void state.load().catch(error => setError(String(error?.message ?? error)));
  }, [state.load]);
  useEffect(() => setDraft(state.bindings), [state.bindings]);

  const errors = bindingsErrors(draft, platform);
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.bindings);
  const saveKey = useShortcutLabel("save");
  const save = async () => {
    if (lock.current || !dirty || errors.length) return;
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      await state.save(draft);
      setNotice(tr("快捷键已保存并立即生效"));
    } catch (error) {
      setError(String((error as Error).message ?? error));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  useShortcut("save", () => {
    if (!root.current?.getBoundingClientRect().width) return false;
    void save();
  }, true, 80);

  const record = (event: KeyboardEvent<HTMLInputElement>, id: ShortcutId) => {
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    const { key, ctrlKey, altKey, shiftKey, metaKey } = event;
    const unmodified = !ctrlKey && !altKey && !shiftKey && !metaKey;
    if (unmodified && key === "Escape") {
      event.currentTarget.blur();
      return;
    }
    if (unmodified && (key === "Delete" || key === "Backspace")) {
      setDraft(value => ({ ...value, [id]: "" }));
      setError("");
      setNotice("");
      event.currentTarget.blur();
      return;
    }
    if (!mac && metaKey) {
      setError(tr("Windows 键组合由系统保留，请使用 Ctrl / Alt / Shift"));
      return;
    }
    const next = eventShortcut(event.nativeEvent, platform);
    if (!next) return;
    setError("");
    setNotice("");
    setDraft(value => ({ ...value, [id]: next }));
    event.currentTarget.blur();
  };

  return <div ref={root} className="dw-shortcuts">
    <div className="dw-shortcuts-actions">
      <Button size="small" appearance="primary" icon={<SaveRegular />}
        disabled={!dirty || saving || !!errors.length || !state.loaded} onClick={() => void save()} title={saveKey}>{tr("保存")}</Button>
      <Button size="small" disabled={!dirty || saving} onClick={() => { setDraft(state.bindings); setError(""); }}>{tr("废弃")}</Button>
      <Button size="small" icon={<ArrowResetRegular />} disabled={saving} onClick={() => {
        setDraft(defaultBindings(platform));
        setError("");
        setNotice(tr("已恢复默认草稿，保存后生效"));
      }}>{tr("恢复全部默认")}</Button>
    </div>
    <small>{mac
      ? tr("仅在 DBFolio 窗口中生效。使用 Command（⌘）或 Control（⌃）组合，系统和文本编辑保留的组合不可分配。")
      : tr("全部为应用内快捷键，仅在 DBFolio 窗口中生效，不注册系统级全局热键。不支持 Windows 保留组合；系统或其它软件占用的按键可能无法收到。")}</small>
    <small>{tr("点击按键栏后按下组合键。Delete 清空，Esc 取消录入。修改后保存生效。编辑器内复制、粘贴、文本撤销等原生按键保持不变。")}</small>
    {error && <p role="alert">{error}</p>}
    {errors.map(message => <p role="alert" key={message}>{message}</p>)}
    {notice && <p role="status">{notice}</p>}
    <div className="dw-shortcuts-list">
      {SHORTCUTS.map(shortcut => <div className="dw-shortcut-row" key={shortcut.id}>
        <label htmlFor={"shortcut-" + shortcut.id}><strong>{shortcut.label}</strong><small>{shortcut.scope}</small></label>
        <Input size="small" id={"shortcut-" + shortcut.id} aria-label={shortcut.label + tr("快捷键")} data-shortcut-recorder readOnly
          value={recording === shortcut.id ? tr("请按组合键…") : displayShortcut(draft[shortcut.id], platform)}
          disabled={saving || !state.loaded} onFocus={() => setRecording(shortcut.id)} onBlur={() => setRecording(null)}
          onKeyDown={event => record(event, shortcut.id)} />
        <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label={tr("清空") + shortcut.label + tr("快捷键")} disabled={saving}
          onClick={() => setDraft(value => ({ ...value, [shortcut.id]: "" }))} />
        <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} aria-label={tr("恢复") + shortcut.label + tr("默认快捷键")} disabled={saving}
          onClick={() => setDraft(value => ({ ...value, [shortcut.id]: defaultBinding(shortcut.key, platform) }))} />
      </div>)}
    </div>
  </div>;
}
