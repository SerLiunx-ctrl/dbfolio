import type { SessionRecord } from "../../ipc/types";
import { useSessionStore } from "../../stores/useSessionStore";
import { useTabStore } from "../../stores/useTabStore";

export async function openSessionWorkspace(session: SessionRecord) {
  const sessions = useSessionStore.getState();
  sessions.setActiveSession(session.id);
  if (sessions.statuses[session.id]) {
    sessions.recordSessionUse(session.id);
    return;
  }

  await sessions.connect(session.id);
  if (!["mysql", "postgres", "sqlite", "dameng"].includes(session.engine)) return;
  const tabs = useTabStore.getState();
  await tabs.loadPinned(session.id);
  if (useSessionStore.getState().activeSessionId === session.id) tabs.restorePinned(session.id);
}
