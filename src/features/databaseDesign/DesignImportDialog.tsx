import { tr } from "../../i18n";
import { useEffect, useState } from "react";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Select,
} from "@fluentui/react-components";
import { api, normalizeError } from "../../ipc";
import { useSessionStore } from "../../stores/useSessionStore";
import { EnvironmentBadge } from "../sessions/EnvironmentBadge";

const systemDatabases = new Set(["information_schema", "mysql", "performance_schema", "sys", "ndbinfo"]);

export function DesignImportDialog({ busy, close, onImport }: {
  busy: boolean;
  close: () => void;
  onImport: (sessionId: string, database: string) => Promise<void>;
}) {
  const sessions = useSessionStore(state => state.sessions);
  const statuses = useSessionStore(state => state.statuses);
  const activeId = useSessionStore(state => state.activeSessionId);
  const connected = sessions.filter(session => session.engine === "mysql" && statuses[session.id]?.connected);
  const [sessionId, setSessionId] = useState(() => connected.some(session => session.id === activeId) ? activeId! : "");
  const [database, setDatabase] = useState("");
  const [databases, setDatabases] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const session = connected.find(item => item.id === sessionId);
  const sourceId = session?.id;
  const available = databases.filter(name => !session?.allowedDatabases || session.allowedDatabases.includes(name));

  useEffect(() => {
    let active = true;
    setDatabase("");
    setDatabases([]);
    setError("");
    setLoading(Boolean(sourceId));
    if (sourceId) {
      void api.listDatabases(sourceId).then(items => {
        if (active) setDatabases(items.map(item => item.name).filter(name => !systemDatabases.has(name.toLowerCase())));
      }).catch(e => {
        if (active) setError(normalizeError(e).message);
      }).finally(() => {
        if (active) setLoading(false);
      });
    }
    return () => { active = false; };
  }, [sourceId]);

  return <Dialog open onOpenChange={(_, data) => { if (!data.open && !busy) close(); }}>
    <DialogSurface className="design-trial-dialog">
      <DialogBody>
        <DialogTitle>{tr("导入 MySQL 表结构")}</DialogTitle>
        <DialogContent className="design-import-content">
          <Field label={tr("MySQL 会话")} required>
            <Select value={sessionId} disabled={busy} onChange={(_, data) => {
              setSessionId(data.value);
              setDatabase("");
              setDatabases([]);
            }}>
              <option value="">{tr("选择已连接的 MySQL 会话")}</option>
              {connected.map(item => <option key={item.id} value={item.id}>{item.name}{item.readOnly ? tr("（只读）") : ""}</option>)}
            </Select>
          </Field>
          {session && <p className="design-muted">{session.host && `${session.host}:${session.port ?? 3306}`} <EnvironmentBadge sessionId={session.id} /></p>}
          <Field label={tr("数据库")} required>
            <Select value={database} disabled={busy || loading || !sourceId} onChange={(_, data) => setDatabase(data.value)}>
              <option value="">{loading ? tr("正在读取数据库…") : tr("选择数据库")}</option>
              {available.map(name => <option key={name} value={name}>{name}</option>)}
            </Select>
          </Field>
          {!connected.length && <p className="design-muted">{tr("请先连接一个 MySQL 会话。")}</p>}
          {session && !loading && !available.length && !error && <p className="design-muted">{tr("当前会话暂无可导入的数据库。")}</p>}
          <p className="design-muted">{tr("导入表结构作为迁移基线。原库仅用于读取元数据。")}</p>
          {busy && <p role="status">{tr("正在导入表结构…")}</p>}
          {error && <p className="design-error" role="alert">{error}</p>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={close}>{tr("取消")}</Button>
          <Button appearance="primary" disabled={busy || loading || !sourceId || !available.includes(database)} onClick={() => {
            if (!sourceId || !available.includes(database)) return;
            setError("");
            void onImport(sourceId, database).catch(e => setError(normalizeError(e).message));
          }}>{tr("导入结构")}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
