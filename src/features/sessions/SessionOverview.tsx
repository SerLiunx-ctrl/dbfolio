import { tr, appLanguage } from "../../i18n";
import { Badge, Button, Spinner } from "@fluentui/react-components";
import { ArrowClockwiseRegular } from "@fluentui/react-icons";
import { Fragment, useEffect, useState } from "react";
import { ConnectionNotice } from "../../app/ConnectionNotice";
import { api } from "../../ipc";
import type { InfoEntry, SessionRecord } from "../../ipc/types";
import { useSessionStore } from "../../stores/useSessionStore";
import { keyLabel, sectionLabel } from "../redis/info-labels";
import { EngineIcon } from "./EngineIcon";
import { EnvironmentBadge } from "./EnvironmentBadge";
import { isMessageQueue, serverEngineLabel } from "./engine";
import { folderLabel } from "./sessionFolders";
import { sessionEndpointLabel } from "./sessionLabels";
import "./session-overview.css";

/** URI 支持认证配置，但概览只显示协议与主机。 */
function endpoint(session: SessionRecord): string {
  const host = session.host ?? "";
  const uri = /^([a-z][a-z\d+.-]*:\/\/)([^/?#]*)/i.exec(host);
  if (uri) return uri[1] + uri[2].slice(uri[2].lastIndexOf("@") + 1);
  return sessionEndpointLabel({ ...session, host: host.slice(host.lastIndexOf("@") + 1) });
}

function Details({ rows }: { rows: { label: string; value: string; title?: string }[] }) {
  return (
    <dl className="dw-session-overview-details">
      {rows.map(({ label, value, title }, index) => (
        <Fragment key={index}>
          <dt title={title}>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

type Snapshot = { entries: InfoEntry[]; capturedAt: Date };

export function SessionOverview({ session }: { session: SessionRecord }) {
  const status = useSessionStore(state => state.statuses[session.id]);
  const connected = status?.connected === true;
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(connected);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!connected) {
      setSnapshot(null);
      setBusy(false);
      setFailed(false);
      return;
    }

    let current = true;
    setBusy(true);
    setFailed(false);
    void api.serverInfo(session.id).then(entries => {
      if (current) setSnapshot({ entries, capturedAt: new Date() });
    }).catch(() => {
      if (current) setFailed(true);
    }).finally(() => {
      if (current) setBusy(false);
    });
    return () => { current = false; };
  }, [session.id, connected, status, revision]);

  const rows = [
    { label: tr("引擎"), value: serverEngineLabel(session.engine, status?.serverVersion) },
    { label: session.engine === "sqlite" ? tr("数据库文件") : tr("连接地址"),
      value: session.engine === "sqlite" ? session.filePath || "—" : endpoint(session) },
    { label: tr("会话分组"), value: session.groupName ? folderLabel(session.groupName) : tr("未分组") },
    { label: tr("客户端模式"), value: session.readOnly ? tr("只读") : tr("读写") },
    { label: tr("用户"), value: session.username },
    { label: tr("服务器版本"), value: status?.serverVersion },
    { label: isMessageQueue(session.engine) ? tr("默认范围") : session.engine === "dameng" ? tr("默认模式") : tr("默认数据库"),
      value: session.engine === "redis" ? String(session.redisDb ?? 0) : session.database },
    { label: tr("认证数据库"), value: session.authSource },
    { label: tr("TLS 设置"), value: session.sslMode || (session.tls ? tr("已启用") : undefined) },
    { label: tr("SSH 隧道"), value: session.network?.ssh ? tr("已配置") : undefined },
    { label: tr("数据库访问范围"), value: session.allowedDatabases?.join(tr("、")) },
  ].flatMap(({ label, value }) => value ? [{ label, value }] : []);

  const groups = new Map<string, { label: string; value: string; title?: string }[]>();
  if (connected && snapshot) {
    for (const entry of snapshot.entries) {
      const redis = session.engine === "redis";
      const section = (redis ? sectionLabel(entry.section).label : entry.section) || tr("其他");
      const key = redis ? keyLabel(entry.key) : { label: entry.key, original: null };
      const row = { label: key.label, value: entry.value, title: key.original ?? undefined };
      const existing = groups.get(section);
      if (existing) existing.push(row);
      else groups.set(section, [row]);
    }
  }

  return (
    <section id="dw-session-overview" className="dw-session-overview" role="tabpanel" aria-labelledby="dw-session-overview-tab">
      <header className="dw-session-overview-header">
        <EngineIcon engine={session.engine} size={22} />
        <h2>{session.name}</h2>
        <EnvironmentBadge sessionId={session.id} />
        <Badge color={connected ? "success" : "subtle"} appearance="tint">{connected ? tr("已连接") : tr("未连接")}</Badge>
      </header>
      <section className="dw-session-overview-card" aria-label={tr("会话配置")}>
        <h3>{tr("会话配置")}</h3>
        <Details rows={rows} />
      </section>
      <section aria-label={tr("服务器信息")}>
        <div className="dw-session-overview-toolbar">
          <h3>{tr("服务器信息")}</h3>
          <Button size="small" disabled={!connected || busy} icon={<ArrowClockwiseRegular />}
            onClick={() => setRevision(value => value + 1)}>{tr("刷新服务器信息")}</Button>
          {connected && snapshot && (
            <time className="dw-session-overview-muted" dateTime={snapshot.capturedAt.toISOString()}>{tr("最近读取 ")}{snapshot.capturedAt.toLocaleTimeString(appLanguage, { hour12: false })}
            </time>
          )}
        </div>
        {!connected && <ConnectionNotice sessionId={session.id} standalone />}
        {connected && busy && <Spinner size="tiny" label={tr("读取服务器信息…")} />}
        {connected && failed && (
          <p role="alert" className="dw-session-overview-error">{tr("读取服务器信息失败，请检查当前账号权限和连接状态。")}{snapshot ? tr("下方为上次成功读取的内容。") : ""}
          </p>
        )}
        {connected && !busy && !failed && groups.size === 0 && (
          <p className="dw-session-overview-muted" role="status">{tr("当前连接暂无可显示的服务器信息。")}</p>
        )}
        <div className="dw-session-overview-groups" aria-busy={connected && busy}>
          {[...groups.entries()].map(([section, entries]) => (
            <section key={section} className="dw-session-overview-card" aria-label={section}>
              <h4>{section}</h4>
              <Details rows={entries} />
            </section>
          ))}
        </div>
      </section>
    </section>
  );
}
