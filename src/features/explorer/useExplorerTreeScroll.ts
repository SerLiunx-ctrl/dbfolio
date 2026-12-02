import { useCallback, useLayoutEffect, useRef } from "react";
import { updateExplorerTreePosition, useExplorerTreeState } from "../../stores/useExplorerTreeState";

export function useExplorerTreeScroll(sessionId: string | undefined, ready: boolean, contentReady: boolean) {
  const tree = useRef<HTMLDivElement>(null);
  const restoring = useRef(true);
  const synchronize = useRef<(() => void) | undefined>(undefined);
  const metadataReady = useRef(contentReady);

  useLayoutEffect(() => {
    const box = tree.current;
    if (!box || !ready || !sessionId) return;
    const desired = useExplorerTreeState.getState().positions[sessionId]?.scrollTop ?? 0;
    restoring.current = desired > 0;
    if (!restoring.current) return;

    let frame = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => schedule());
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!restoring.current || box.clientHeight === 0) return;
        clearTimeout(settle);
        if (box.scrollTop === desired || box.scrollHeight - box.clientHeight >= desired) {
          box.scrollTop = desired;
          restoring.current = false;
          observer.disconnect();
        } else if (metadataReady.current) {
          // Let newly mounted tree branches finish their expand transition before clamping.
          settle = setTimeout(() => {
            if (!restoring.current || box.clientHeight === 0) return;
            box.scrollTop = desired;
            restoring.current = false;
            observer.disconnect();
          }, 180);
        }
      });
    };
    synchronize.current = schedule;
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    schedule();

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      synchronize.current = undefined;
    };
  }, [sessionId, ready]);

  useLayoutEffect(() => {
    metadataReady.current = contentReady;
    synchronize.current?.();
  }, [contentReady]);

  const stopRestoring = useCallback(() => { restoring.current = false; }, []);

  return {
    tree,
    stopRestoring,
    saveScroll: (scrollTop: number) => {
      if (ready && sessionId && !restoring.current) updateExplorerTreePosition(sessionId, { scrollTop });
    },
  };
}
