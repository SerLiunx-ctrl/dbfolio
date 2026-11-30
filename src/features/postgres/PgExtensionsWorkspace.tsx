import { Button, Input, Select, Spinner } from "@fluentui/react-components";
import { ArrowClockwiseRegular, SearchRegular } from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import { normalizeError } from "../../ipc";
import { trackedInvoke } from "../../ipc/taskInvoke";
import { useExplorerStore } from "../../stores/useExplorerStore";
import { useSessionStore } from "../../stores/useSessionStore";
import type { PgExtensionsTab } from "../../stores/useTabStore";
import { ConfirmSqlDialog } from "../table/ConfirmSqlDialog";
import "./pg-extensions.css";

interface Extension {
  name: string;
  installedVersion: string | null;
  defaultVersion: string | null;
  schema: string | null;
  description: string;
  canInstall: boolean;
  canManage: boolean;
  updateAvailable: boolean;
}
type Operation = "install" | "update" | "remove";
interface Change {
  name: string;
  operation: Operation;
  installedVersion: string | null;
  targetVersion: string | null;
}
interface Preview { sql: string; dependents: string[] }
const actions = {install:"启用", update:"升级", remove:"移除"};

export function PgExtensionsWorkspace({tab, active}:{tab:PgExtensionsTab; active:boolean}) {
  const {sessionId, database} = tab;
  const session = useSessionStore(s => s.sessions.find(v => v.id === sessionId));
  const [items, setItems] = useState<Extension[]>([]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [change, setChange] = useState<Change | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setBusy(true);
    setError("");
    trackedInvoke<Extension[]>("pg_extension_catalog", {sessionId, database})
      .then(value => { if (current) setItems(value); })
      .catch(e => { if (current) { setError(normalizeError(e).message); setItems([]); } })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [active, database, sessionId, revision]);

  function select(item: Extension, operation: Operation) {
    setPreview(null);
    setChange({ name:item.name, operation, installedVersion:item.installedVersion,
      targetVersion: operation === "remove" ? null : item.defaultVersion });
  }
  function action(item: Extension, operation: Operation) {
    const permitted = operation === "install" ? item.canInstall : item.canManage;
    const reason = !session || session.readOnly ? "会话为只读" : !permitted ? "当前账号权限不足" : "";
    return <Button size="small" disabled={busy || Boolean(reason)} title={reason || undefined}
      aria-label={actions[operation]+" "+item.name} onClick={() => select(item,operation)}>{actions[operation]}</Button>;
  }
  const needle = search.trim().toLowerCase();
  const shown = items.filter(v =>
    (filter === "all" || (filter === "enabled" && v.installedVersion) ||
      (filter === "available" && !v.installedVersion) || (filter === "updates" && v.updateAvailable)) &&
    [v.name, v.description, v.schema].some(s => s?.toLowerCase().includes(needle)));

  return <section className="dw-pg-extensions" aria-label="PostgreSQL 数据库扩展">
    <header><strong>数据库扩展 · {database}</strong>
      <Input size="small" contentBefore={<SearchRegular/>} aria-label="搜索扩展" placeholder="搜索扩展、Schema 或说明"
        value={search} onChange={(_,d) => setSearch(d.value)}/>
      <Select size="small" aria-label="扩展状态" value={filter} onChange={(_,d) => setFilter(d.value)}>
        <option value="all">全部扩展</option><option value="enabled">已启用</option>
        <option value="available">未启用</option><option value="updates">可升级</option>
      </Select>
      <Button size="small" icon={<ArrowClockwiseRegular/>} disabled={busy} onClick={() => setRevision(v => v+1)}>刷新</Button>
    </header>
    {busy && <Spinner size="tiny" label="读取扩展目录…"/>}
    {error && <p role="alert">{error}</p>}
    {!error && <div className="dw-pg-ext-scroll"><table><thead><tr>
      <th>扩展</th><th>状态</th><th>当前版本</th><th>服务器默认版本</th><th>Schema</th><th>说明</th><th>操作</th>
    </tr></thead><tbody>{shown.map(item => <tr key={item.name}>
      <th scope="row">{item.name}</th><td>{item.updateAvailable ? "可升级" : item.installedVersion ? "已启用" : "未启用"}</td>
      <td>{item.installedVersion ?? "—"}</td><td>{item.defaultVersion ?? "—"}</td><td>{item.schema ?? "—"}</td>
      <td className="dw-pg-ext-description">{item.description || "—"}</td>
      <td><div className="dw-pg-ext-actions">{item.installedVersion
        ? <>{item.updateAvailable && action(item,"update")}{action(item,"remove")}</>
        : action(item,"install")}</div></td>
    </tr>)}</tbody></table>{!busy && !shown.length && <p>没有匹配的扩展</p>}</div>}
    {change && <ConfirmSqlDialog open visible={active} title={actions[change.operation]+"扩展 · "+change.name}
      tabId={tab.id} sessionId={sessionId}
      description={<div>目标数据库 · {database}
        {change.operation === "update" && <p>{change.installedVersion} → {change.targetVersion}</p>}
        {change.operation === "remove" && preview && <div className="dw-pg-ext-dependents">
          {preview.dependents.length ? <><strong>依赖此扩展的对象（{preview.dependents.length}）</strong>
            <ul>{preview.dependents.map(name => <li key={name}>{name}</li>)}</ul></> : "未发现外部直接依赖"}
        </div>}</div>}
      warning={change.operation === "remove" ? "将移除扩展及其自带对象。存在阻止移除的依赖时，PostgreSQL 将拒绝操作。" : undefined}
      loadPreview={async () => {
        const result = await trackedInvoke<Preview>("pg_extension_preview",{sessionId, database, change});
        setPreview(result);
        return [result.sql];
      }}
      onApply={() => trackedInvoke<void>("pg_extension_apply",{sessionId, database, change})}
      onDone={() => {
        setRevision(v => v+1);
        window.dispatchEvent(new CustomEvent("dw:pg-extensions-changed",{detail:{sessionId,database}}));
        void useExplorerStore.getState().loadTables(sessionId, database).catch(() => {});
      }}
      onClose={() => setChange(null)}/>}
  </section>;
}
