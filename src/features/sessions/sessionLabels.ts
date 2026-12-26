import { tr } from "../../i18n";
import type { SessionRecord } from "../../ipc/types";
import { CONNECTION_ENGINE_LABELS, serverEngineLabel } from "./engine";
import { folderLabel } from "./sessionFolders";

export function sessionEndpointLabel(session: SessionRecord): string {
  if (session.engine === "sqlite") {
    return session.filePath?.split(/[\\/]/).pop() ?? "SQLite";
  }
  const port = session.port ? ":" + session.port : "";
  return (session.host ?? "") + port;
}

export function sessionSearchText(session: SessionRecord, serverVersion?: string | null): string {
  return [
    session.name,
    sessionEndpointLabel(session),
    session.filePath ?? "",
    CONNECTION_ENGINE_LABELS[session.engine],
    serverEngineLabel(session.engine, serverVersion),
    session.groupName ? folderLabel(session.groupName) : tr("未分组"),
  ].join(" ").toLowerCase();
}
