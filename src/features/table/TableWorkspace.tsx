import { tr } from "../../i18n";
import {objectCapabilities} from './objectCapabilities';
import {TableViewTabs} from './TableViewTabs';
import { openAnalysis } from "../analysis/AnalysisWorkspace";
import { newPlan } from "../analysis/model";
import { qualifiedTableSql } from "../grid/value";
import {
  Button,
  Spinner,
  Tag,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { DataBarVerticalRegular, AddRegular, ArrowClockwiseRegular, CodeRegular, FlashRegular, MyLocationRegular } from "@fluentui/react-icons";
import { updateDraft } from "../../stores/useWorkspace";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../ipc";
import type { TableMeta } from "../../ipc/types";
import { useExplorerStore } from "../../stores/useExplorerStore";
import { useFocusMode } from "../../stores/useFocusMode";
import { useSettingsStore } from "../../stores/useSettingsStore";
import { useNotify } from "../../app/toast";
import { useSessionStore } from "../../stores/useSessionStore";
import { confirmEdits } from "../../stores/useEditGuard";
import { useTabStore, type TableTab, type TableView } from "../../stores/useTabStore";
import { ENGINE_COLORS } from "../sessions/engine";
import {
  ColumnsPanel,
  DdlPanel,
  ForeignKeysPanel,
  IndexesPanel,
} from "./StructurePanel";
import { InfoPanel } from "./InfoPanel";
import { objectDisplayName } from "./objectName";
import { TableDataPanel } from "./TableDataPanel";
import type { ColumnFocusRequest } from "./useColumnFocus";

export const useTableWorkspaceStyles = makeStyles({
  root: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  header: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "10px",
    padding: "8px 12px 6px",
    flexShrink: 0,
    background:
      "linear-gradient(90deg, color-mix(in srgb, var(--dw-accent) 10%, transparent), transparent 65%)",
  },
  title: {
    minWidth: 0,
    overflowWrap: "anywhere",
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
  },
  engineDot: {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    flexShrink: 0,
  },
  tabLabel: { display: "inline-flex", alignItems: "center", gap: "4px" },
  tabCount: { flexShrink: 0, fontVariantNumeric: "tabular-nums", lineHeight: "1" },
  spacer: { flex: 1 },
  content: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
  },
  panel: {
    flex: 1,
    minHeight: 0,
    flexDirection: "column",
  },
  centered: {
    flex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: tokens.colorNeutralForeground3,
    gap: "10px",
    flexDirection: "column",
  },
});

interface Props {
  tab: TableTab;
  active: boolean;
}

export function TableWorkspace({ tab, active }: Props) {
  const styles = useTableWorkspaceStyles();
  const notify = useNotify();
  const connected = useSessionStore(s => Boolean(s.statuses[tab.sessionId]));
  const session = useSessionStore((s) => s.sessions.find((x) => x.id === tab.sessionId));
  const openQuery = useTabStore((s) => s.openQuery);
  const closeTab = useTabStore((s) => s.close);

  const [detail, setDetail] = useState<TableMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<TableView>(tab.view);
  const [columnFocus, setColumnFocus] = useState<ColumnFocusRequest | null>(null);
  const handledColumnFocus = useRef<string | null>(null);
  // 已访问过的页签保持挂载，切换时不重新加载数据
  const [visited, setVisited] = useState<Set<TableView>>(() => new Set([tab.view]));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.tableDetail(
        tab.sessionId,
        tab.database,
        tab.table,
        tab.schema,
      );
      setDetail(result);
    } catch (err) {
      const message =
        typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : String(err);
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [tab.database, tab.schema, tab.sessionId, tab.table]);

  useEffect(() => {
    setColumnFocus(null);
    setView(tab.view);
    setVisited(new Set([tab.view]));
    void load();
  }, [tab.id, load, tab.view]);

  useEffect(()=>{if(detail)useTabStore.getState().setTableKind(tab.id,detail.kind);},[detail,tab.id,tab.objectKind]);

  const selectView = (next: TableView) => {
    setView(next);
    setVisited((current) => new Set(current).add(next));
  };
  const locateColumn = (name: string) => {
    setColumnFocus({ name });
    selectView("structure");
  };
  useEffect(() => {
    if (!active || !tab.columnFocus || handledColumnFocus.current === tab.columnFocus.token) return;
    handledColumnFocus.current = tab.columnFocus.token;
    setColumnFocus(tab.columnFocus.name ? { name: tab.columnFocus.name } : null);
    setView("structure");
    setVisited(current => new Set(current).add("structure"));
  }, [active, tab.columnFocus]);

  const capabilities = detail ? objectCapabilities(detail) : null;
  const currentView = (view === 'indexes' && !capabilities?.indexes || view === 'foreignKeys' && !capabilities?.foreignKeys) && detail ? 'structure' : view;
  const objectTable = detail?.kind === 'table';
  const supportsTriggers = !!detail && !capabilities?.materialized && (session?.engine === 'mysql' ? objectTable : session?.engine === 'postgres' || session?.engine === 'sqlite');
  const fullName = objectDisplayName(session?.engine ?? "mysql", tab.database, tab.schema, tab.table);

  const locateTable = () => {
    useFocusMode.setState({active:false});
    const settings = useSettingsStore.getState();
    if (settings.sidebarCollapsed) {
      void settings.setSidebarCollapsed(false).catch(error => notify.error(error, tr("保存侧栏状态失败")));
    }
    useExplorerStore.setState({tableReveal:{
      sessionId:tab.sessionId, database:tab.database, schema:tab.schema, table:tab.table,
    }});
  };

  const openSelectQuery = () => {
    if (!session) return;
    openQuery(tab.sessionId, tab.database);
  };

  return (
    <div className={styles.root}>
      <div className={`${styles.header} dw-table-heading`}>
        {session && (
          <span
            className={styles.engineDot}
            style={{ backgroundColor: ENGINE_COLORS[session.engine] }}
          />
        )}
        <span className={styles.title}>{fullName}</span>
        {detail && (
          <Tag size="small" appearance="brand">
            {capabilities?.materialized ? tr("物化视图") : detail.kind === "view" ? tr("视图") : tr("表")}
          </Tag>
        )}
        <Button size="small" appearance="subtle" icon={<MyLocationRegular />}
          aria-label={tr("在对象浏览器中定位")} title={tr("在对象浏览器中定位")}
          disabled={!connected} onClick={locateTable}/>
        <div className={styles.spacer} />

        <Button
          appearance="subtle"
          size="small"
          icon={<CodeRegular />}
          onClick={openSelectQuery}
        >{tr("新建查询")}</Button>

        {objectTable&&<Button size="small" appearance="subtle" icon={<DataBarVerticalRegular/>} onClick={()=>useTabStore.getState().openEr(tab.sessionId,tab.database,{table:tab.table,schema:tab.schema})}>{tr("查看关联")}</Button>}
        <Button size="small" appearance="subtle" icon={<DataBarVerticalRegular/>} onClick={()=>useTabStore.getState().openDictionary(tab.sessionId,tab.database,{table:tab.table,schema:tab.schema})}>{tr("数据字典")}</Button>
        {supportsTriggers&&<Button size="small" appearance="subtle" icon={<FlashRegular/>} onClick={()=>useTabStore.getState().openTriggers(tab.sessionId,tab.database,tab.table,tab.schema)}>{tr("触发器")}</Button>}
        <Button size="small" appearance="subtle" icon={<DataBarVerticalRegular/>} disabled={!session} title={tr("新建独立分析，预填当前对象的 SQL，不使用当前数据页或筛选")} onClick={()=>{if(!session)return;const plan=newPlan(tab.sessionId,tab.database);plan.metadataSource={table:tab.table,schema:tab.schema??""};plan.name=(tab.table+tr(" 分析")).slice(0,120);plan.query="SELECT * FROM "+qualifiedTableSql(session.engine,tab.database,tab.schema,tab.table)+";";openAnalysis(plan);}}>{tr("新建分析")}</Button>
        {objectTable&&session?.engine!=="dameng"&&<Button size="small" appearance="subtle" icon={<AddRegular/>} onClick={()=>window.dispatchEvent(new CustomEvent("dw:generation",{detail:{sessionId:tab.sessionId,database:tab.database,schema:tab.schema??null,object:tab.table}}))}>{tr("数据生成")}</Button>}

        {currentView!=="info"&&<Button
          appearance="subtle"
          size="small"
          icon={loading ? <Spinner size="tiny" /> : <ArrowClockwiseRegular />}
          disabled={loading}
          onClick={async () => { if (await confirmEdits(e => e.tabId === tab.id)) await load(); }}
        >{tr("刷新元数据")}</Button>}
      </div>
      {detail&&<TableViewTabs view={currentView} onSelect={selectView} indexes={capabilities?.indexes??false} foreignKeys={capabilities?.foreignKeys??false} counts={detail?{columns:detail.columns.length,indexes:detail.indexes.length,foreignKeys:detail.foreignKeys.length}:undefined}/>}
      <div className={styles.content}>
        {loading && !detail ? (
          <div className={styles.centered}>
            <Spinner label={tr("加载对象信息…")} />
          </div>
        ) : error && !detail ? (
          <div className={styles.centered}>
            <span>{error}</span>
            <Button onClick={() => void load()}>{tr("重试")}</Button>
          </div>
        ) : detail && session ? (
          <>
            {visited.has("data") && (
              <div
                className={`${styles.panel} dw-enter`}
                style={{ display: currentView === "data" ? "flex" : "none" }}
              >
                <TableDataPanel
                  tab={tab}
                  active={active && currentView === "data"}
                  detail={detail}
                  engine={session.engine}
                  readOnly={session.readOnly}
                  onChanged={() => void load()}
                />
              </div>
            )}
            {(visited.has("structure")||currentView==="structure") && (
              <div
                className={`${styles.panel} dw-enter`}
                style={{ display: currentView === "structure" ? "flex" : "none" }}
              >
                <ColumnsPanel
                  columnFocus={columnFocus}
                  active={active && currentView === "structure"}
                  tab={tab}
                  detail={detail}
                  engine={session.engine}
                  readOnly={session.readOnly}
                  onChanged={() => void load()}
                  onDropped={() => closeTab(tab.id)}
                />
              </div>
            )}
            {capabilities?.indexes && visited.has("indexes") && (
              <div
                className={`${styles.panel} dw-enter`}
                style={{ display: currentView === "indexes" ? "flex" : "none" }}
              >
                <IndexesPanel
                  onColumnClick={locateColumn}
                  tab={tab}
                  detail={detail}
                  engine={session.engine}
                  readOnly={session.readOnly}
                  onChanged={() => void load()}
                />
              </div>
            )}
            {capabilities?.foreignKeys && visited.has("foreignKeys") && (
              <div
                className={`${styles.panel} dw-enter`}
                style={{ display: currentView === "foreignKeys" ? "flex" : "none" }}
              >
                <ForeignKeysPanel
                  onColumnClick={locateColumn}
                  tab={tab}
                  detail={detail}
                  engine={session.engine}
                  readOnly={session.readOnly}
                  onChanged={() => void load()}
                />
              </div>
            )}
            {visited.has("ddl") && (
              <div
                className={`${styles.panel} dw-enter`}
                style={{ display: currentView === "ddl" ? "flex" : "none" }}
              >
                <DdlPanel detail={detail} engine={session.engine} onOpenQuery={sql=>{
                  openQuery(tab.sessionId,tab.database,id=>updateDraft(id,{sql,database:tab.database,sessionId:tab.sessionId,updatedAt:new Date().toISOString(),name:tab.table+" DDL"}));
                }}/>
              </div>
            )}
            {visited.has("info") && (
              <div
                className={`${styles.panel} dw-enter`}
                style={{ display: currentView === "info" ? "flex" : "none" }}
              >
                <InfoPanel detail={detail} tab={tab} onChanged={()=>void load()} />
              </div>
            )}
          </>
        ) : null}
        {session === undefined && (
          <div className={styles.centered}>{tr("会话已不存在，请关闭此页签")}</div>
        )}
      </div>
    </div>
  );
}
