import { tr } from "../i18n";
import { Button } from "@fluentui/react-components";
import { CircleFilled, DataBarVerticalRegular, SparkleRegular } from "@fluentui/react-icons";
import { serverEngineLabel } from "../features/sessions/engine";
import { EnvironmentBadge } from "../features/sessions/EnvironmentBadge";
import { useSessionStore } from "../stores/useSessionStore";
import { useTabStore } from "../stores/useTabStore";
import { ProductivityHub } from "./ProductivityHub";
import { TaskCenter } from "./TaskCenter";
import { WorkbenchHub } from "./WorkbenchHub";
import "./status-bar.css";

export function StatusBar() {
  const sessions = useSessionStore(s => s.sessions);
  const statuses = useSessionStore(s => s.statuses);
  const activeTab = useTabStore(s => s.tabs.find(tab => tab.id === s.activeId));
  const connectedCount = Object.keys(statuses).length;
  const session = activeTab && "sessionId" in activeTab
    ? sessions.find(s => s.id === activeTab.sessionId)
    : undefined;
  const status = session ? statuses[session.id] : undefined;
  const engineLabel = session ? serverEngineLabel(session.engine, status?.serverVersion) : "";
  const objectPath = activeTab && activeTab.kind !== "redis"
    ? [activeTab.database, activeTab.kind === "table" ? activeTab.schema : null,
      activeTab.kind === "table" ? activeTab.table : null].filter(Boolean).join(".")
    : "";

  return (
    <footer className="dw-status-bar" aria-label={tr("状态栏")}>
      <div className="dw-status-row">
        <WorkbenchHub />
        <div className="dw-status-context">
          <span className="dw-status-connections">
            <CircleFilled fontSize={8} className={connectedCount ? "is-connected" : undefined} />
            {connectedCount ? tr("{0} 个连接", connectedCount) : tr("未连接")}
          </span>
          {session && (
            <span className="dw-status-session" title={[session.name, engineLabel, status?.serverVersion].filter(Boolean).join(" · ")}>
              <span className="dw-status-ellipsis">{session.name} · {engineLabel}</span>
              <EnvironmentBadge sessionId={session.id} />
              {status?.serverVersion && <span>· {status.serverVersion}</span>}
            </span>
          )}
          {objectPath && <span className="dw-status-ellipsis dw-status-object" title={objectPath}>{objectPath}</span>}
        </div>
        <nav className="dw-status-tools" aria-label={tr("常用工具")}>
          <ProductivityHub />
          <Button size="small" appearance="subtle" icon={<DataBarVerticalRegular />}
            aria-label={tr("数据分析")} title={tr("数据分析")}
            onClick={() => window.dispatchEvent(new Event("dw:analysis"))}>
            <span className="dw-status-action-label">{tr("数据分析")}</span>
          </Button>
          <Button size="small" appearance="subtle" icon={<SparkleRegular />}
            aria-label={tr("AI 数据库设计")} title={tr("AI 数据库设计")}
            onClick={() => window.dispatchEvent(new Event("dw:database-design"))}>
            <span className="dw-status-action-label">{tr("AI 数据库设计")}</span>
          </Button>
          <TaskCenter />
        </nav>
      </div>
    </footer>
  );
}
