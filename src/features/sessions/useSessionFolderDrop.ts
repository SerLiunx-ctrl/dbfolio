import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

interface DragState {
  id: string;
  pointerId: number;
  originX: number;
  originY: number;
  x: number;
  y: number;
  active: boolean;
}

// 指针拖动与 Windows 原生 SQLite 文件拖放各自处理。
export function useSessionFolderDrop(
  list: RefObject<HTMLDivElement | null>,
  onDrop: (id: string, folder: string | null) => void,
) {
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [target, setTarget] = useState<string | undefined>();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    let frame = 0;
    let hover: { key: string; since: number } | null = null;
    let dropKey: string | undefined;

    const hitFolder = (x: number, y: number) => {
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-session-folder-drop]");
      return row && list.current?.contains(row) ? row.dataset.sessionFolderDrop : undefined;
    };

    const tick = (now: number) => {
      const current = drag.current;
      const host = list.current;
      if (!current?.active || !host) return;
      const { x, y } = current;
      const rect = host.getBoundingClientRect();
      if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) {
        if (y < rect.top + 24) host.scrollTop -= 7;
        else if (y > rect.bottom - 24) host.scrollTop += 7;
      }
      const next = hitFolder(x, y);
      if (next !== dropKey) {
        setTarget(next);
        dropKey = next;
        hover = next === undefined ? null : { key: next, since: now };
      }
      if (hover && now - hover.since >= 480) {
        const key = hover.key;
        setExpanded(previous => previous.has(key) ? previous : new Set([...previous, key]));
        hover = null;
      }
      frame = requestAnimationFrame(tick);
    };

    const clear = () => {
      if (!drag.current) return;
      cancelAnimationFrame(frame);
      drag.current = null;
      hover = null;
      dropKey = undefined;
      setDraggedId(null);
      setTarget(undefined);
      setExpanded(previous => previous.size ? new Set() : previous);
    };

    const move = (event: PointerEvent) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      if (!(event.buttons & 1)) { clear(); return; }
      current.x = event.clientX;
      current.y = event.clientY;
      if (!current.active) {
        if (Math.hypot(current.x - current.originX, current.y - current.originY) < 6) return;
        current.active = true;
        suppressClick.current = true;
        setDraggedId(current.id);
        frame = requestAnimationFrame(tick);
      }
      event.preventDefault();
    };

    const finish = (event: PointerEvent) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const key = current.active ? hitFolder(event.clientX, event.clientY) : undefined;
      clear();
      if (key !== undefined) drop.current(current.id, JSON.parse(key) as string | null);
    };

    const cancelWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !drag.current?.active) return;
      event.preventDefault();
      event.stopPropagation();
      clear();
    };

    document.addEventListener("pointermove", move, { passive: false });
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", clear);
    document.addEventListener("keydown", cancelWithEscape, true);
    window.addEventListener("blur", clear);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", clear);
      document.removeEventListener("keydown", cancelWithEscape, true);
      window.removeEventListener("blur", clear);
      drag.current = null;
    };
  }, [list]);

  const start = (event: ReactPointerEvent, id: string) => {
    if (event.button !== 0 || !event.isPrimary || event.pointerType === "touch") return;
    drag.current = {
      id, pointerId: event.pointerId, originX: event.clientX, originY: event.clientY,
      x: event.clientX, y: event.clientY, active: false,
    };
  };

  const consumeClick = () => {
    const suppressed = suppressClick.current;
    suppressClick.current = false;
    return suppressed;
  };

  return { start, consumeClick, resetClick: consumeClick, draggedId, target, expanded };
}
