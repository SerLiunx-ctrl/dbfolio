import { tr, appLanguage } from "../../i18n";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, Input, Select, Spinner, Tab, TabList, Tooltip } from "@fluentui/react-components";
import {
  AddRegular,
  ArrowRightRegular,
  DataBarVerticalRegular,
  PlugConnectedRegular,
  SearchRegular,
  SparkleRegular,
} from "@fluentui/react-icons";
import { useNotify } from "../../app/toast";
import { api } from "../../ipc";
import type { SessionRecord } from "../../ipc/types";
import { useSessionStore } from "../../stores/useSessionStore";
import { EngineIcon } from "./EngineIcon";
import { EnvironmentBadge } from "./EnvironmentBadge";
import { serverEngineLabel } from "./engine";
import { folderIncludes, folderLabel } from "./sessionFolders";
import { sessionEndpointLabel, sessionSearchText } from "./sessionLabels";
import "./connection-home.css";

interface ConnectionHomeProps {
  onNewConnection: () => void;
  onOpenSession: (session: SessionRecord) => void | Promise<void>;
  onOpenDesign: () => void;
  onOpenAnalysis?: () => void;
}

const RECENT_COUNT = 6;
const UNGROUPED_OPTION = "ungrouped";
const FOLDER_PREFIX = "folder:";
const SORT_SETTING_KEY = "ui_connection_home_sort";
const SORT_LABELS = {
  recent: tr("最近使用优先"),
  nameAsc: tr("名称升序"),
  nameDesc: tr("名称降序"),
  folder: tr("按文件夹"),
} as const;
type SessionSort = keyof typeof SORT_LABELS;
const nameCollator = new Intl.Collator(appLanguage, { numeric: true, sensitivity: "base" });
let pendingSortWrite: Promise<void> = Promise.resolve();

function isSessionSort(value: string | null): value is SessionSort {
  return value !== null && Object.prototype.hasOwnProperty.call(SORT_LABELS, value);
}

function sortSessions(sessions: SessionRecord[], sort: SessionSort, recentIds: readonly string[]) {
  const byName = (a: SessionRecord, b: SessionRecord) => nameCollator.compare(a.name, b.name);
  switch (sort) {
    case "nameAsc": return sessions.sort(byName);
    case "nameDesc": return sessions.sort((a, b) => byName(b, a));
    case "folder": {
      const labels = new Map(sessions.flatMap(({ groupName }) => groupName ? [[groupName, folderLabel(groupName)]] : []));
      return sessions.sort((a, b) => {
        if (a.groupName && b.groupName) {
          const byFolder = nameCollator.compare(labels.get(a.groupName) ?? "", labels.get(b.groupName) ?? "");
          return byFolder || a.groupName.localeCompare(b.groupName) || byName(a, b);
        }
        return Number(Boolean(b.groupName)) - Number(Boolean(a.groupName)) || byName(a, b);
      });
    }
    case "recent": {
      const ranks = new Map(recentIds.map((id, index) => [id, index]));
      return sessions.sort((a, b) =>
        (ranks.get(a.id) ?? recentIds.length) - (ranks.get(b.id) ?? recentIds.length) || byName(a, b),
      );
    }
  }
}

function SessionRow({ session, onOpenSession }: Pick<ConnectionHomeProps, "onOpenSession"> & { session: SessionRecord }) {
  const status = useSessionStore(state => state.statuses[session.id]);
  const phase = useSessionStore(state => state.phases[session.id]);
  const connected = Boolean(status?.connected);
  const connecting = phase?.state === "connecting";
  const failed = !connected && !connecting && Boolean(phase?.error);
  const state = connecting ? "connecting" : connected ? "connected" : failed ? "failed" : "disconnected";
  const stateLabel = connecting ? tr("连接中") : connected ? tr("已连接") : failed ? (phase?.lost ? tr("连接已断开") : tr("连接失败")) : tr("未连接");
  const actionLabel = connecting ? tr("连接中") : connected ? tr("打开") : failed ? tr("重试连接") : tr("连接");
  const actionName = actionLabel + " " + session.name;
  const engineLabel = serverEngineLabel(session.engine, status?.serverVersion);
  const endpoint = sessionEndpointLabel(session);
  const folder = session.groupName ? folderLabel(session.groupName) : "";
  const detail = [engineLabel, endpoint, folder, session.readOnly && tr("只读")].filter(Boolean).join(" · ");
  const fullDetail = [engineLabel, session.filePath ?? endpoint, folder, session.readOnly && tr("只读")].filter(Boolean).join(" · ");

  return (
    <li className="dw-connection-home-row">
      <span className="dw-connection-home-engine" aria-hidden="true">
        <EngineIcon engine={session.engine} size={18} />
      </span>
      <div className="dw-connection-home-identity">
        <div className="dw-connection-home-name-line">
          <strong className="dw-connection-home-name" title={session.name}>{session.name}</strong>
          <EnvironmentBadge sessionId={session.id} compact />
        </div>
        <div className="dw-connection-home-meta" title={fullDetail}>{detail}</div>
      </div>
      <span className="dw-connection-home-state" data-state={state} title={failed ? phase?.error : undefined}>
        <span className="dw-connection-home-dot" aria-hidden="true" />
        {stateLabel}
      </span>
      <Tooltip content={(failed && phase?.error) || actionName} relationship="description">
        <Button
          className="dw-connection-home-open"
          size="small"
          appearance="secondary"
          icon={connecting ? <Spinner size="tiny" /> : connected ? <ArrowRightRegular /> : <PlugConnectedRegular />}
          aria-label={actionName}
          disabled={connecting}
          onClick={() => void onOpenSession(session)}
        >
          {actionLabel}
        </Button>
      </Tooltip>
    </li>
  );
}

export function ConnectionHome({ onNewConnection, onOpenSession, onOpenDesign, onOpenAnalysis }: ConnectionHomeProps) {
  const sessions = useSessionStore(state => state.sessions);
  const statuses = useSessionStore(state => state.statuses);
  const folders = useSessionStore(state => state.folders);
  const pinnedIds = useSessionStore(state => state.pinnedSessionIds);
  const recentIds = useSessionStore(state => state.recentSessionIds);
  const loading = useSessionStore(state => state.loading);
  const [scope, setScope] = useState<"recent" | "all">("recent");
  const [search, setSearch] = useState("");
  const [folderOption, setFolderOption] = useState("");
  const [sort, setSort] = useState<SessionSort>("recent");
  const sortRevision = useRef(0);
  const notify = useNotify();
  const id = useId();
  const panelId = id + "-panel";

  useEffect(() => {
    let disposed = false;
    void pendingSortWrite.then(() => api.settingsGet(SORT_SETTING_KEY)).then(value => {
      if (!disposed && sortRevision.current === 0 && isSessionSort(value)) setSort(value);
    }).catch(() => {});
    return () => { disposed = true; };
  }, []);

  const changeSort = (value: string) => {
    if (!isSessionSort(value)) return;
    const revision = ++sortRevision.current;
    setSort(value);
    pendingSortWrite = pendingSortWrite.then(() => api.settingsSet(SORT_SETTING_KEY, value)).catch(error => {
      if (sortRevision.current === revision) notify.error(error, tr("保存会话排序失败"));
    });
  };

  const byId = useMemo(() => new Map(sessions.map(session => [session.id, session])), [sessions]);
  const pinned = pinnedIds.flatMap(key => byId.get(key) ?? []);
  const pinnedKeys = new Set(pinned.map(session => session.id));
  const recent = recentIds.flatMap(key => byId.get(key) ?? [])
    .slice(0, RECENT_COUNT)
    .filter(session => !pinnedKeys.has(session.id));
  const folderKey = folderOption.startsWith(FOLDER_PREFIX) ? folderOption.slice(FOLDER_PREFIX.length) : "";
  const selectedFolder = folderKey && folders.includes(folderKey) ? folderKey : "";
  const selectedOption = selectedFolder ? FOLDER_PREFIX + selectedFolder : folderOption === UNGROUPED_OPTION ? UNGROUPED_OPTION : "";
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = scope === "all" ? sortSessions(sessions.filter(session => {
    const group = session.groupName;
    if (selectedOption === UNGROUPED_OPTION && group) return false;
    if (selectedFolder && (!group || !folderIncludes(selectedFolder, group))) return false;
    const haystack = sessionSearchText(session, statuses[session.id]?.serverVersion);
    return terms.every(term => haystack.includes(term));
  }), sort, recentIds) : [];

  return (
    <section className="dw-connection-home" aria-labelledby={id + "-heading"}>
      <div className="dw-connection-home-content">
        <header className="dw-connection-home-header">
          <h1 id={id + "-heading"}>{tr("最近会话")}</h1>
          <Button size="small" appearance="primary" icon={<AddRegular />} onClick={onNewConnection}>{tr("新建连接")}</Button>
        </header>
        <div className="dw-connection-home-tools" aria-label={tr("工作台工具")} role="group">
          <Button size="small" appearance="subtle" icon={<SparkleRegular />} onClick={onOpenDesign}>{tr("AI 数据库设计")}</Button>
          {onOpenAnalysis && (
            <Button size="small" appearance="subtle" icon={<DataBarVerticalRegular />} onClick={onOpenAnalysis}>{tr("数据分析")}</Button>
          )}
        </div>

        <div className="dw-connection-home-panel">
          {sessions.length === 0 ? (
            <div className="dw-connection-home-empty">
              {loading ? <Spinner size="tiny" label={tr("正在载入会话")} /> : <>
                <strong>{tr("还没有已保存的连接")}</strong>
                <span>{tr("新建连接后即可在这里打开。")}</span>
              </>}
            </div>
          ) : (
            <>
              <TabList
                className="dw-connection-home-tabs"
                size="small"
                aria-label={tr("会话范围")}
                selectedValue={scope}
                onTabSelect={(_, data) => setScope(data.value === "all" ? "all" : "recent")}
              >
                <Tab id={id + "-recent"} aria-controls={panelId} value="recent">{tr("最近使用")}</Tab>
                <Tab id={id + "-all"} aria-controls={panelId} value="all">{tr("全部会话")}</Tab>
              </TabList>
              <div role="tabpanel" id={panelId} aria-labelledby={id + "-" + scope}>
                {scope === "recent" ? <>
                  {pinned.length > 0 && (
                    <div className="dw-connection-home-section">
                      <h2>{tr("固定会话")}</h2>
                      <ul className="dw-connection-home-list" aria-label={tr("固定会话")}>
                        {pinned.map(session => <SessionRow key={session.id} session={session} onOpenSession={onOpenSession} />)}
                      </ul>
                    </div>
                  )}
                  {recent.length > 0 && (
                    <div className="dw-connection-home-section">
                      <h2>{tr("最近打开")}</h2>
                      <ul className="dw-connection-home-list" aria-label={tr("最近打开")}>
                        {recent.map(session => <SessionRow key={session.id} session={session} onOpenSession={onOpenSession} />)}
                      </ul>
                    </div>
                  )}
                  {pinned.length === 0 && recent.length === 0 && (
                    <div className="dw-connection-home-empty">
                      <strong>{tr("暂无最近使用的会话")}</strong>
                      <Button appearance="outline" size="small" onClick={() => setScope("all")}>{tr("查看全部会话")}</Button>
                    </div>
                  )}
                </> : (
                  <>
                    <div className="dw-connection-home-filters">
                      <Input
                        size="small"
                        aria-label={tr("搜索会话")}
                        placeholder={tr("搜索名称、地址或引擎")}
                        contentBefore={<SearchRegular />}
                        value={search}
                        onChange={(_, data) => setSearch(data.value)}
                        type="search"
                      />
                      <Select
                        size="small"
                        aria-label={tr("会话文件夹")}
                        value={selectedOption}
                        onChange={(_, data) => setFolderOption(data.value)}
                      >
                        <option value="">{tr("全部文件夹")}</option>
                        <option value={UNGROUPED_OPTION}>{tr("未分组")}</option>
                        {folders.map(folder => (
                          <option key={folder} value={FOLDER_PREFIX + folder}>{folderLabel(folder)}</option>
                        ))}
                      </Select>
                      <Select
                        size="small"
                        aria-label={tr("排序")}
                        value={sort}
                        onChange={(_, data) => changeSort(data.value)}
                      >
                        {Object.entries(SORT_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </Select>
                    </div>
                    {shown.length > 0 ? (
                      <ul className="dw-connection-home-list" aria-label={tr("全部会话")}>
                        {shown.map(session => <SessionRow key={session.id} session={session} onOpenSession={onOpenSession} />)}
                      </ul>
                    ) : <div className="dw-connection-home-empty"><strong>{tr("没有符合条件的会话")}</strong></div>}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
