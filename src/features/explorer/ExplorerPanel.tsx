import { tr } from "../../i18n";
import {loadExplorerDatabaseVisibility,loadExplorerVisibility,toggleExplorerViews,useExplorerVisibility,visibilityKey} from '../../stores/useExplorerVisibility';
import './explorer-actions.css';
import {MqExplorer} from '../message-queue/MqExplorer';
import {isMessageQueue} from '../sessions/engine';
import { MongoExplorer } from "../mongo/MongoExplorer";
import { DockTitle } from "../../app/DockLayout";
import { ConnectionNotice } from "../../app/ConnectionNotice";
import {
  Button,
  MenuItem,
  MenuList,
  Spinner,
  Tree,
  TreeItem,
  TreeItemLayout,
  makeStyles,
  mergeClasses,
  tokens,
} from "@fluentui/react-components";
import {
  AddRegular,
  ArrowClockwiseRegular,
  ArrowExportRegular,
  CodeRegular,
  CopyRegular,
  DatabaseRegular,
  DeleteRegular,
  EyeFilled,
  EyeRegular,
  EyeOffRegular,
  FolderRegular,
  PanelLeftContractRegular,
  FlashRegular,
  InfoRegular,
  KeyMultipleRegular,
  SettingsRegular,
  TableFilled,
  TableRegular,
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ContextMenuPortal, ContextMenuSurface } from "../../app/ContextMenuPortal";
import { useNotify } from "../../app/toast";
import { api } from "../../ipc";
import { formatBytes, type DatabaseMeta, type InfoEntry, type TableRef } from "../../ipc/types";
import { tablesKey, useExplorerStore } from "../../stores/useExplorerStore";
import { EMPTY_TREE_ITEMS, loadExplorerTreeState, updateExplorerTreePosition, useExplorerTreeState } from "../../stores/useExplorerTreeState";
import { useSessionStore } from "../../stores/useSessionStore";
import { useTabStore } from "../../stores/useTabStore";
import { InfoDialog } from "../info/InfoDialog";
import { ConfirmSqlDialog } from "../table/ConfirmSqlDialog";

import { CreateDatabaseDialog } from "./CreateDatabaseDialog";
import { ObjectFinder } from "./ObjectFinder";
import { DatabaseVisibilityButton } from "./DatabaseVisibilityButton";
import { DatabaseContextMenu } from "./DatabaseContextMenu";
import { FavoriteButton } from "./FavoriteButton";
import { useExplorerTreeScroll } from "./useExplorerTreeScroll";

const useStyles = makeStyles({
  panel: {
    width: "100%",
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "6px 8px 4px 10px",
    flexShrink: 0,
  },
  headerTitle: {
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
  },
  treeWrap: {
    flex: 1,
    minHeight: 0,
    overflowX: "hidden",
    overflowY: "auto",
    scrollbarGutter: "stable",
    padding: "0 6px 8px",
  },
  dbIcon: {
    color: tokens.colorBrandForeground1,
  },
  tableIcon: {
    color: tokens.colorPaletteGreenForeground2,
  },
  viewIcon: {
    color: tokens.colorPalettePurpleForeground2,
  },
  placeholder: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "10px",
    padding: "24px",
    textAlign: "center",
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    lineHeight: "20px",
  },
  loadingBox: {
    display: "flex",
    justifyContent: "center",
    paddingTop: "32px",
  },
  treeItem: {
    borderRadius: "4px",
    transition: "background-color 140ms cubic-bezier(0.33, 0, 0.67, 1)",
  },
  selected: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
  },
  contextOverlay: {
    position: "fixed",
    inset: 0,
    zIndex: 998,
  },
  contextMenu: {
    position: "fixed",
    zIndex: 999,
    minWidth: "180px",
    padding: "4px",
    borderRadius: "6px",
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    boxShadow: tokens.shadow16,
  },
});

const NO_DATABASES: readonly DatabaseMeta[] = [];
const databaseBranch = (database: string) => "db:" + database;
const schemaBranch = (database: string, schema: string | null) => "schema:" + JSON.stringify([database, schema]);

function groupBySchema(tables: TableRef[]) {
  const groups = new Map<string | null, TableRef[]>();
  for (const table of tables) {
    const schema = table.schema ?? null;
    const group = groups.get(schema);
    if (group) group.push(table);
    else groups.set(schema, [table]);
  }
  return [...groups];
}

const MYSQL_SYSTEM_DATABASES = new Set(['information_schema', 'mysql', 'performance_schema', 'sys']);

interface ContextMenuState {
  x: number;
  y: number;
  kind: "database" | "table";
  database: string;
  table?: TableRef;
}

export function ExplorerPanel(){const session=useSessionStore(s=>s.sessions.find(item=>item.id===s.activeSessionId));return session?.engine==="mongodb"?<MongoExplorer key={session.id} session={session}/>:<SqlExplorerPanel/>;}
function SqlExplorerPanel() {
  const styles = useStyles();
  const notify = useNotify();

  const sessions = useSessionStore((s) => s.sessions);
  const statuses = useSessionStore((s) => s.statuses);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);

  const databases = useExplorerStore((s) => s.databases);
  const tables = useExplorerStore((s) => s.tables);
  const loading = useExplorerStore((s) => s.loading);
  const tableReveal = useExplorerStore((s) => s.tableReveal);
  const selectedDatabase = useExplorerStore((s) => s.selectedDatabase);
  const loadDatabases = useExplorerStore((s) => s.loadDatabases);
  const loadTables = useExplorerStore((s) => s.loadTables);

  const openTable = useTabStore((s) => s.openTable);
  const openQuery = useTabStore((s) => s.openQuery);
  const openRedis = useTabStore((s) => s.openRedis);
  const tabs = useTabStore((s) => s.tabs);
  const hiddenViews = useExplorerVisibility(s => s.hiddenViews);
  const savingViews = useExplorerVisibility(s => s.savingViews);
  useEffect(()=>{void loadExplorerVisibility().catch(error=>notify.error(error,tr("读取视图显隐设置失败")));},[notify]);
  const activeTab = useTabStore((s) => s.tabs.find((tab) => tab.id === s.activeId));

  const treeReady = useExplorerTreeState(state => state.ready);
  const [databaseVisibilityReady, setDatabaseVisibilityReady] = useState(false);
  const [branchFailures, setBranchFailures] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    void loadExplorerTreeState().catch(error => notify.error(error, tr("读取对象树位置失败")));
    let active = true;
    void loadExplorerDatabaseVisibility().catch(() => {}).finally(() => {
      if (active) setDatabaseVisibilityReady(true);
    });
    return () => { active = false; };
  }, [notify]);
  const revealRow = useRef<HTMLDivElement>(null);
  const attemptedReveal = useRef<typeof tableReveal>(null);
  const finishedReveal = useRef<typeof tableReveal>(null);
  const [searchDatabases, setSearchDatabases] = useState<Record<string, string>>({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [createDatabase, setCreateDatabase] = useState(false);
  const [dropDatabase, setDropDatabase] = useState<string | null>(null);
  const [dropTable, setDropTable] = useState<{ database: string; table: TableRef } | null>(
    null,
  );
  const [infoDialog, setInfoDialog] = useState<{
    title: string;
    entries: InfoEntry[];
  } | null>(null);
  const [infoLoading, setInfoLoading] = useState(false);

  const openDatabaseInfo = async (database: string) => {
    if (!session) return;
    setInfoLoading(true);
    setInfoDialog({ title: tr("数据库信息 · {0}", database), entries: [] });
    try {
      const entries = await api.databaseInfo(session.id, database);
      setInfoDialog({ title: tr("数据库信息 · {0}", database), entries });
    } catch (error) {
      notify.error(error, tr("读取数据库信息失败"));
      setInfoDialog(null);
    } finally {
      setInfoLoading(false);
    }
  };

  const session = sessions.find((s) => s.id === activeSessionId) ?? null;
  const savedOpenItems = useExplorerTreeState(state =>
    (activeSessionId && state.positions[activeSessionId]?.openItems) || EMPTY_TREE_ITEMS,
  );
  const openItems = useMemo(() => new Set(savedOpenItems), [savedOpenItems]);
  const reveal = tableReveal && tableReveal.sessionId === session?.id && (
    tableReveal.fromSearch || (activeTab?.kind === "table" &&
      tableReveal.sessionId === activeTab.sessionId && tableReveal.database === activeTab.database &&
      tableReveal.table === activeTab.table && (tableReveal.schema ?? null) === (activeTab.schema ?? null))
  ) ? tableReveal : null;
  const readOnly=!session || session.readOnly;
  const connected = session ? Boolean(statuses[session.id]) : false;
  const availableDatabases = session ? databases[session.id] : undefined;
  const allowedDatabases = session?.allowedDatabases;
  const engine = session?.engine;
  const supportsDatabaseVisibility = engine !== "sqlite";
  const hiddenDatabases = useExplorerVisibility(state => session ? state.hiddenDatabases[session.id] : undefined);
  const databaseList = useMemo(() => {
    // Preserve the order within user and system databases.
    const allowed = availableDatabases?.filter(db => !allowedDatabases || allowedDatabases.includes(db.name));
    return engine === "mysql"
      ? allowed?.sort((a, b) => Number(MYSQL_SYSTEM_DATABASES.has(a.name.toLowerCase())) - Number(MYSQL_SYSTEM_DATABASES.has(b.name.toLowerCase())))
      : allowed;
  }, [availableDatabases, allowedDatabases, engine]);
  const visibleDatabases = useMemo(() => {
    if (supportsDatabaseVisibility && !databaseVisibilityReady) return NO_DATABASES;
    if (!supportsDatabaseVisibility || !hiddenDatabases?.length) return databaseList ?? NO_DATABASES;
    const hidden = new Set(hiddenDatabases);
    return databaseList?.filter(db => !hidden.has(db.name)) ?? NO_DATABASES;
  }, [databaseList, databaseVisibilityReady, hiddenDatabases, supportsDatabaseVisibility]);
  const treeDatabases = useMemo(() => {
    if (!reveal || visibleDatabases.some(db => db.name === reveal.database)) return visibleDatabases;
    if (!databaseVisibilityReady) return visibleDatabases;
    return databaseList?.filter(db => db.name === reveal.database || visibleDatabases.includes(db)) ?? visibleDatabases;
  }, [databaseList, databaseVisibilityReady, reveal, visibleDatabases]);
  const databasesLoading = session ? Boolean(loading["db:" + session.id]) : false;
  const sessionId = session?.id;
  const needsDatabaseTables = connected && engine !== "redis" && Boolean(engine && !isMessageQueue(engine));
  const expandedDatabases = useMemo(() => needsDatabaseTables
    ? treeDatabases.filter(db => openItems.has(databaseBranch(db.name)))
    : NO_DATABASES, [needsDatabaseTables, openItems, treeDatabases]);
  const metadataReady = expandedDatabases.every(db => {
    const key = tablesKey(sessionId ?? "", db.name);
    return Boolean(tables[key]) || branchFailures.has(key);
  });
  const { tree, stopRestoring, saveScroll } = useExplorerTreeScroll(
    sessionId, treeReady && connected && treeDatabases.length > 0, metadataReady,
  );

  useEffect(() => {
    if (!sessionId || !connected || (engine && isMessageQueue(engine)) || databases[sessionId]) return;
    loadDatabases(sessionId).catch(error => notify.error(error, tr("加载数据库列表失败")));
  }, [sessionId, engine, connected, databases, loadDatabases, notify]);

  // Restore expanded branches with two concurrent metadata reads.
  useEffect(() => {
    if (!sessionId || !expandedDatabases.length) return;
    let active = true;
    let cursor = 0;
    const restoreBranch = async () => {
      while (active && cursor < expandedDatabases.length) {
        const database = expandedDatabases[cursor++].name;
        const key = tablesKey(sessionId, database);
        if (useExplorerStore.getState().tables[key] || branchFailures.has(key)) continue;
        try {
          await loadTables(sessionId, database);
        } catch {
          if (active) setBranchFailures(current => current.has(key) ? current : new Set([...current, key]));
        }
      }
    };
    void Promise.all([restoreBranch(), restoreBranch()]);
    return () => { active = false; };
  }, [sessionId, expandedDatabases, branchFailures, loadTables]);

  const scrollToRevealedTable = useCallback(() => {
    const row = revealRow.current;
    if (!reveal || !row || finishedReveal.current === reveal ||
        useExplorerStore.getState().tableReveal !== reveal) return;
    for (let group = row.parentElement; group; group = group.parentElement) {
      if (group.getAttribute("role") !== "group") continue;
      if (group.clientHeight + 1 < group.scrollHeight ||
          group.getAnimations().some(animation => animation.pending || animation.playState === "running")) return;
    }
    stopRestoring();
    if (reveal.fromSearch) row.closest<HTMLElement>('[role="treeitem"]')?.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest", inline: "nearest" });
    finishedReveal.current = reveal;
  }, [reveal, stopRestoring]);

  useEffect(() => {
    if (!reveal || !connected || !databaseList || !treeReady || finishedReveal.current === reveal) return;
    const { sessionId, database } = reveal;
    if (!databaseList.some(db => db.name === database)) {
      finishedReveal.current = reveal;
      notify.error(tr("当前会话无法浏览此数据库"), tr("定位对象失败"));
      return;
    }

    const branch = databaseBranch(database);
    const schema = engine === "postgres" ? schemaBranch(database, reveal.schema ?? null) : branch;
    if (!openItems.has(branch) || !openItems.has(schema)) {
      updateExplorerTreePosition(sessionId, { openItems: [...new Set([...openItems, branch, schema])] });
      return;
    }

    const key = tablesKey(sessionId, database);
    if (loading[key]) return;
    const found = tables[key]?.some(table => table.name === reveal.table &&
      (table.schema ?? null) === (reveal.schema ?? null));
    if (!found) {
      if (attemptedReveal.current === reveal) {
        finishedReveal.current = reveal;
        notify.error(tr("对象列表中没有此表或视图"), tr("定位对象失败"));
        return;
      }
      attemptedReveal.current = reveal;
      void loadTables(sessionId, database).catch(error => {
        if (useExplorerStore.getState().tableReveal !== reveal || finishedReveal.current === reveal) return;
        finishedReveal.current = reveal;
        notify.error(error, tr("加载对象列表失败"));
      });
      return;
    }

    const frame = requestAnimationFrame(scrollToRevealedTable);
    return () => cancelAnimationFrame(frame);
  }, [reveal, connected, databaseList, treeReady, engine, openItems, loading, tables, loadTables, notify, scrollToRevealedTable]);

  const locateResult = (database: string, table: TableRef) => {
    if (!sessionId) return;
    stopRestoring();
    useExplorerStore.setState({
      tableReveal: { sessionId, database, table: table.name, schema: table.schema, fromSearch: true },
    });
  };

  const collapseAll = () => {
    if (!sessionId) return;
    stopRestoring();
    if (tree.current) tree.current.scrollTop = 0;
    updateExplorerTreePosition(sessionId, { openItems: EMPTY_TREE_ITEMS, scrollTop: 0 });
    if (reveal) useExplorerStore.setState({ tableReveal: null });
  };

  const handleTableClick = useCallback(
    (table: TableRef, database: string) => {
      if (!session) return;
      if (useExplorerStore.getState().tableReveal?.fromSearch) useExplorerStore.setState({ tableReveal: null });
      openTable({
        sessionId: session.id,
        database,
        schema: table.schema ?? null,
        table: table.name,
        objectKind: table.kind,
      });
    },
    [session, openTable],
  );


  const openContextMenu = (
    event: React.MouseEvent,
    state: Omit<ContextMenuState, "x" | "y">,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ ...state, x: event.clientX, y: event.clientY });
  };

  const refreshTables = (database: string) => {
    if (!session) return;
    const key = tablesKey(session.id, database);
    void loadTables(session.id, database).then(() => {
      setBranchFailures(current => {
        if (!current.has(key)) return current;
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }).catch(error => notify.error(error, tr("刷新数据表失败")));
  };

  const toggleViews = (database:string) => {
    if(session)void toggleExplorerViews(session.id,database).catch(error=>notify.error(error,tr("保存视图显隐设置失败")));
  };
  const contextTable = contextMenu?.table;
  if(session&&isMessageQueue(session.engine))return <MqExplorer key={session.id} sessionId={session.id}/>;
  return (
    <aside className={styles.panel}>
      <div className={styles.header}>
        <DockTitle panel="explorer" menuActions={needsDatabaseTables ? (
          <MenuItem icon={<PanelLeftContractRegular />} disabled={!openItems.size} onClick={collapseAll}>{tr("全部折叠")}</MenuItem>
        ) : undefined}>
          <span className={styles.headerTitle}>{tr("对象浏览器")}</span>
        </DockTitle>
        {session && connected && session.engine !== "sqlite" && session.engine !== "redis" && (
          <Button
            appearance="subtle"
            size="small"
            icon={<AddRegular />}
            disabled={readOnly}
            title={session.engine==="dameng"?(readOnly?tr("只读会话不能新建模式"):tr("新建模式")):readOnly?tr("只读会话不能新建数据库"):tr("新建数据库")}
            onClick={() => setCreateDatabase(true)}
          />
        )}
      </div>

      {!session && (
        <div className={styles.placeholder}>
          <DatabaseRegular fontSize={36} />{tr("在左侧选择一个会话")}<br />{tr("双击会话可快速连接")}</div>
      )}

      {session && connected && (
        <ObjectFinder
          key={"finder:" + session.id}
          sessionId={session.id}
          redis={session.engine === "redis"}
          databases={visibleDatabases}
          preferredDatabase={searchDatabases[session.id] ??
            (activeTab?.sessionId === session.id ? activeTab.database : undefined) ??
            (selectedDatabase?.sessionId === session.id ? selectedDatabase.database : undefined) ?? session.database ?? undefined}
          onLocate={locateResult}
          visibilityControl={supportsDatabaseVisibility && (
            <DatabaseVisibilityButton
              sessionId={session.id}
              databases={databaseList?.map(database => database.name) ?? []}
              busy={databasesLoading}
              onRefresh={() => {
                void loadDatabases(session.id).catch(error => notify.error(error, tr("刷新数据库列表失败")));
              }}
            />
          )}
        />
      )}

      {session && !connected && (
        <div className={styles.placeholder}>
          <span>{tr("会话「")}{session.name}{tr("」")}</span>
          <ConnectionNotice sessionId={session.id} standalone />
        </div>
      )}

      {session && connected && databasesLoading && !databaseList && (
        <div className={styles.loadingBox}>
          <Spinner size="tiny" label={tr("加载数据库…")} />
        </div>
      )}

      {session && connected && databaseVisibilityReady && !databasesLoading && !treeDatabases.length && (
        <div className={styles.placeholder}>
          {databaseList?.length ? tr("所有数据库均已隐藏") : tr("暂无数据库")}
        </div>
      )}
      {session && connected && treeDatabases.length > 0 && (
        <div key={"tree:" + session.id} ref={tree} className={mergeClasses(styles.treeWrap, "dw-explorer-tree")}
          onScroll={event => saveScroll(event.currentTarget.scrollTop)}
          onPointerDown={stopRestoring} onWheel={stopRestoring} onKeyDown={stopRestoring}>
          <Tree
            aria-label={tr("数据库对象")}
            openItems={openItems}
            onOpenChange={(_, data) => {
              const branch = String(data.value);
              updateExplorerTreePosition(session.id, { openItems: Array.from(data.openItems, String) });
              if (!data.open && reveal && (branch === databaseBranch(reveal.database) ||
                  branch === schemaBranch(reveal.database, reveal.schema ?? null))) {
                useExplorerStore.setState({ tableReveal: null });
              }
              if (data.open && branch.startsWith("db:")) {
                const database = branch.slice(3);
                setSearchDatabases(current => ({ ...current, [session.id]: database }));
                setBranchFailures(current => {
                  const key = tablesKey(session.id, database);
                  if (!current.has(key)) return current;
                  const next = new Set(current);
                  next.delete(key);
                  return next;
                });
              }
            }}
          >
            {treeDatabases.map((database) => {
              if (session.engine === "redis") {
                const isSelected =
                  activeTab?.kind === "redis" &&
                  activeTab.sessionId === session.id &&
                  activeTab.database === database.name;
                return (
                  <TreeItem
                    key={database.name}
                    itemType="leaf"
                    value={`rdb:${database.name}`}
                  >
                    <TreeItemLayout
                      className={mergeClasses(styles.treeItem, "dw-database-row", isSelected && styles.selected)}
                      iconBefore={
                        <DatabaseRegular fontSize={16} className={styles.dbIcon} />
                      }
                      onClick={() =>
                        openRedis(
                          session.id,
                          database.name,
                          `${session.name} · ${database.name}`,
                        )
                      }
                      onContextMenu={(event) =>
                        openContextMenu(event, {
                          kind: "database",
                          database: database.name,
                        })
                      }
                    >
                      {database.name}
                      {database.comment ? (
                        <span
                          style={{
                            marginLeft: 6,
                            fontSize: 11,
                            color: tokens.colorNeutralForeground3,
                          }}
                        >
                          {database.comment}
                        </span>
                      ) : null}
                    </TreeItemLayout>
                  </TreeItem>
                );
              }
              const key = tablesKey(session.id, database.name);
              const tableList = tables[key];
              const tablesLoading = Boolean(loading[key]);
              const databaseVisibilityKey = visibilityKey(session.id, database.name);
              const viewsHidden = hiddenViews[databaseVisibilityKey] === true;
              const viewAction = viewsHidden ? tr("显示") : tr("隐藏");
              const visibleTables = (tableList ?? []).filter(table => table.kind !== "view" ||
                !viewsHidden ||
                (reveal?.database === database.name && reveal.table === table.name &&
                  (reveal.schema ?? null) === (table.schema ?? null)));
              const locateMotion = reveal?.database === database.name ? {
                onMotionFinish: (_: unknown, { direction }: { direction: string }) => {
                  if (direction === "enter") requestAnimationFrame(scrollToRevealedTable);
                },
              } : undefined;

              const renderTable = (table: TableRef) => {
                const isRevealTarget = reveal?.database === database.name && reveal.table === table.name &&
                  (reveal.schema ?? null) === (table.schema ?? null);
                const isLocateSelection = isRevealTarget && reveal?.fromSearch;
                const isSelected =
                  !reveal?.fromSearch && activeTab?.kind === "table" &&
                  activeTab.sessionId === session.id &&
                  activeTab.database === database.name &&
                  activeTab.table === table.name && (activeTab.schema??null)===(table.schema??null);
                const isOpen = tabs.some(
                  (tab) =>
                    tab.kind === "table" &&
                    tab.sessionId === session.id &&
                    tab.database === database.name &&
                    tab.table === table.name && (tab.schema??null)===(table.schema??null),
                );
                const rowKey = JSON.stringify([database.name, table.schema ?? null, table.name]);
                return (
                  <TreeItem
                    key={rowKey}
                    itemType="leaf"
                    aria-current={isSelected || isLocateSelection || undefined}
                    value={"tbl:" + rowKey}
                    onKeyDown={event => {
                      if (event.key === "Enter" && event.target === event.currentTarget) handleTableClick(table, database.name);
                    }}
                  >
                    <TreeItemLayout
                      ref={isRevealTarget ? revealRow : undefined}
                      className={mergeClasses(
                        styles.treeItem,
                        "dw-object-table-row",
                        (isSelected || isLocateSelection) && styles.selected,
                      )}
                      iconBefore={
                        table.kind === "view" ? (
                          isOpen ? (
                            <EyeFilled fontSize={16} className={styles.viewIcon} />
                          ) : (
                            <EyeRegular fontSize={16} className={styles.viewIcon} />
                          )
                        ) : isOpen ? (
                          <TableFilled
                            fontSize={16}
                            className={styles.tableIcon}
                          />
                        ) : (
                          <TableRegular
                            fontSize={16}
                            className={styles.tableIcon}
                          />
                        )
                      }
                      title={[
                        [database.name, table.schema, table.name].filter(Boolean).join("."),
                        table.engine,
                        table.rowEstimate !== null && table.rowEstimate !== undefined
                          ? tr("约 {0} 行", table.rowEstimate.toLocaleString())
                          : null,
                        table.sizeBytes != null ? `${session.engine === "mysql" ? tr("估算大小：") : ""}${formatBytes(table.sizeBytes)}` : null,
                        table.comment,
                        isOpen ? tr("已打开") : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      onClick={() => handleTableClick(table, database.name)}
                      onContextMenu={(event) =>
                        openContextMenu(event, {
                          kind: "table",
                          database: database.name,
                          table,
                        })
                      }
                    >
                      <span className="dw-object-table-cells">
                        <span className="dw-object-ellipsis">{table.name}</span>
                        <FavoriteButton item={{ sessionId: session.id, database: database.name, schema: table.schema, kind: "table", name: table.name }} />
                        <span className="dw-object-table-size">{table.sizeBytes != null ? formatBytes(table.sizeBytes) : ""}</span>
                      </span>
                    </TreeItemLayout>
                  </TreeItem>
                );
              };

              return (
                <TreeItem
                  key={database.name}
                  itemType="branch"
                  value={databaseBranch(database.name)}
                >
                  <TreeItemLayout
                    className={mergeClasses(styles.treeItem,"dw-database-row")}
                    actions={{visible:true,children:<span className="dw-database-actions" role="group" aria-label={tr("{0} 快捷操作", database.name)} onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={viewsHidden ? <EyeOffRegular /> : <EyeRegular />}
                        aria-label={tr("{0}视图 {1}", viewAction, database.name)}
                        title={tr("{0}本库视图（不关闭已打开页签）", viewAction)}
                        aria-pressed={!viewsHidden}
                        aria-busy={savingViews[databaseVisibilityKey]}
                        onClick={() => toggleViews(database.name)}
                      />
                      <Button size="small" appearance="subtle" icon={<ArrowClockwiseRegular/>} aria-label={tr("刷新对象 {0}", database.name)} title={tr("刷新对象")} disabled={tablesLoading} onClick={()=>refreshTables(database.name)}/>
                      <Button size="small" appearance="subtle" icon={<CodeRegular/>} aria-label={tr("新建查询 {0}", database.name)} title={tr("新建查询")} onClick={()=>openQuery(session.id,database.name)}/>
                    </span>}}
                    iconBefore={
                      <DatabaseRegular fontSize={16} className={styles.dbIcon} />
                    }
                    onClick={() => { if(session&&session.engine!=="redis"){useExplorerStore.setState({selectedDatabase:{sessionId:session.id,database:database.name}});useTabStore.getState().setActive(null);} }}
                    onContextMenu={(event) =>
                      openContextMenu(event, { kind: "database", database: database.name })
                    }
                  >
                    {database.name}
                    {database.name === "main" && database.comment ? (
                      <span
                        style={{
                          marginLeft: 6,
                          fontSize: 11,
                          color: tokens.colorNeutralForeground3,
                        }}
                      >
                        {database.comment.split(/[\\/]/).pop()}
                      </span>
                    ) : null}
                  </TreeItemLayout>
                  <Tree aria-label={database.name + tr(" 对象")} collapseMotion={locateMotion}>
                    {!tableList && !branchFailures.has(key) && (
                      <TreeItem itemType="leaf" value={"loading:" + database.name}>
                        <TreeItemLayout>{tr("加载中…")}</TreeItemLayout>
                      </TreeItem>
                    )}
                    {!tableList && branchFailures.has(key) && (
                      <TreeItem itemType="leaf" value={"error:" + database.name}>
                        <TreeItemLayout>{tr("加载失败，请刷新对象重试")}</TreeItemLayout>
                      </TreeItem>
                    )}
                    {engine === "postgres" ? groupBySchema(visibleTables).map(([schema, schemaTables]) => {
                      const label = schema ?? tr("默认 Schema");
                      const value = schemaBranch(database.name, schema);
                      return <TreeItem key={value} itemType="branch" value={value}>
                        <TreeItemLayout className={mergeClasses(styles.treeItem, "dw-schema-row")}
                          iconBefore={<FolderRegular fontSize={16} />} title={label}>
                          <span className="dw-object-ellipsis">{label}</span>
                        </TreeItemLayout>
                        <Tree aria-label={label + tr(" 对象")} collapseMotion={locateMotion}>
                          {schemaTables.map(renderTable)}
                        </Tree>
                      </TreeItem>;
                    }) : visibleTables.map(renderTable)}
                  </Tree>
                </TreeItem>
              );
            })}
          </Tree>
        </div>
      )}

      {contextMenu?.kind === "database" && session && session.engine !== "redis" ? (
        <DatabaseContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          session={session}
          database={contextMenu.database}
          viewsHidden={Boolean(hiddenViews[visibilityKey(session.id, contextMenu.database)])}
          onClose={() => setContextMenu(null)}
          onToggleViews={() => toggleViews(contextMenu.database)}
          onRefresh={() => refreshTables(contextMenu.database)}
          onInfo={() => void openDatabaseInfo(contextMenu.database)}
          onCreateDatabase={() => setCreateDatabase(true)}
          onDropDatabase={() => setDropDatabase(contextMenu.database)}
        />
      ) : contextMenu && (
        <ContextMenuPortal>
          <div className={styles.contextOverlay} onClick={() => setContextMenu(null)} />
          <ContextMenuSurface
            className={`${styles.contextMenu} dw-context-menu`} x={contextMenu.x} y={contextMenu.y}>
            <MenuList>
              {session?.engine==="mysql" && contextTable?.kind==="table" && <MenuItem icon={<ArrowExportRegular />} onClick={()=>{useTabStore.getState().openSqlExport({sessionId:session.id,database:contextMenu.database,tables:[contextTable.name],allTables:false});window.dispatchEvent(new Event("dw:show-workspace"));setContextMenu(null);}}>{tr("导出 SQL 文件…")}</MenuItem>}
              {contextMenu.kind === "database" && session?.engine === "redis" ? (
                <>
                  <MenuItem
                    icon={<KeyMultipleRegular />}
                    onClick={() => {
                      if (session) {
                        openRedis(
                          session.id,
                          contextMenu.database,
                          `${session.name} · ${contextMenu.database}`,
                        );
                      }
                      setContextMenu(null);
                    }}
                  >{tr("浏览键")}</MenuItem>
                  <MenuItem
                    icon={<ArrowClockwiseRegular />}
                    onClick={() => {
                      if (session) {
                        loadDatabases(session.id).catch(() => {});
                      }
                      setContextMenu(null);
                    }}
                  >{tr("刷新逻辑库")}</MenuItem>
                  <MenuItem
                    icon={<CopyRegular />}
                    onClick={() => {
                      void navigator.clipboard.writeText(contextMenu.database);
                      notify.success(tr("已复制逻辑库名"), contextMenu.database);
                      setContextMenu(null);
                    }}
                  >{tr("复制库名")}</MenuItem>
                </>
              ) : (
                <>
                  {contextMenu.table?.kind==="table"&&<MenuItem icon={<TableRegular/>} onClick={()=>{if(session&&contextMenu.table)useTabStore.getState().openEr(session.id,contextMenu.database,{table:contextMenu.table.name,schema:contextMenu.table.schema});setContextMenu(null);}}>{tr("查看关联")}</MenuItem>}
                  <MenuItem icon={<TableRegular/>} onClick={()=>{if(session&&contextMenu.table)useTabStore.getState().openDictionary(session.id,contextMenu.database,{table:contextMenu.table.name,schema:contextMenu.table.schema});setContextMenu(null);}}>{tr("数据字典")}</MenuItem>
                  {session&&['mysql','postgres','sqlite'].includes(session.engine)&&contextMenu.table?.kind==='table'&&<MenuItem icon={<FlashRegular/>} onClick={()=>{useTabStore.getState().openTriggers(session.id,contextMenu.database,contextMenu.table!.name,contextMenu.table!.schema);setContextMenu(null);}}>{tr("触发器")}</MenuItem>}
                  {contextMenu.table?.kind==="table"&&<MenuItem icon={<AddRegular />} onClick={()=>{if(session&&contextMenu.table)window.dispatchEvent(new CustomEvent("dw:generation",{detail:{sessionId:session.id,database:contextMenu.database,schema:contextMenu.table.schema??null,object:contextMenu.table.name}}));setContextMenu(null);}}>{tr("生成测试数据…")}</MenuItem>}
                  <MenuItem icon={<TableRegular />}
                    onClick={() => {
                      if (session && contextMenu.table) {
                        openTable({
                          sessionId: session.id,
                          database: contextMenu.database,
                          schema: contextMenu.table.schema ?? null,
                          table: contextMenu.table.name,
                        });
                      }
                      setContextMenu(null);
                    }}
                  >{tr("打开数据")}</MenuItem>
                  <MenuItem icon={<SettingsRegular />}
                    onClick={() => {
                      if (session && contextMenu.table) {
                        openTable(
                          {
                            sessionId: session.id,
                            database: contextMenu.database,
                            schema: contextMenu.table.schema ?? null,
                            table: contextMenu.table.name,
                          },
                          "structure",
                        );
                      }
                      setContextMenu(null);
                    }}
                  >{tr("打开结构")}</MenuItem>
                  <MenuItem
                    icon={<InfoRegular />}
                    onClick={() => {
                      if (session && contextMenu.table) {
                        openTable(
                          {
                            sessionId: session.id,
                            database: contextMenu.database,
                            schema: contextMenu.table.schema ?? null,
                            table: contextMenu.table.name,
                          },
                          "info",
                        );
                      }
                      setContextMenu(null);
                    }}
                  >
                    {contextMenu.table?.kind==="view"?tr("视图信息"):tr("表信息")}
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      if (session && contextMenu.table) {
                        openTable(
                          {
                            sessionId: session.id,
                            database: contextMenu.database,
                            schema: contextMenu.table.schema ?? null,
                            table: contextMenu.table.name,
                          },
                          "ddl",
                        );
                      }
                      setContextMenu(null);
                    }}
                    icon={<EyeRegular />}
                  >{tr("查看 DDL")}</MenuItem>
                  {!readOnly && contextMenu.table?.kind === "table" && (<MenuItem icon={<DeleteRegular />}
                    onClick={() => {
                      setDropTable({
                        database: contextMenu.database,
                        table: contextMenu.table as TableRef,
                      });
                      setContextMenu(null);
                    }}
                  >{tr("删除表")}</MenuItem>)}
                </>
              )}
            </MenuList>
          </ContextMenuSurface>
        </ContextMenuPortal>
      )}

      {session && createDatabase && session.engine !== "sqlite" && session.engine !== "redis" && (
        <CreateDatabaseDialog
          open
          sessionId={session.id}
          engine={session.engine}
          onClose={() => setCreateDatabase(false)}
          onDone={() => loadDatabases(session.id).catch(() => {})}
        />
      )}



      <InfoDialog
        open={infoDialog !== null}
        title={infoDialog?.title ?? ""}
        entries={infoDialog?.entries ?? []}
        loading={infoLoading}
        onClose={() => setInfoDialog(null)}
      />

      {session && dropDatabase && (
        <ConfirmSqlDialog
          open
          title={tr("删除{0} · {1}", session.engine==="dameng"?tr("模式"):tr("数据库"), dropDatabase)}
          sessionId={session.id}
          warning={session.engine==="dameng"?tr("将删除模式 {0}；非空模式需先处理其对象，默认不级联删除。", dropDatabase):tr("将删除数据库 {0} 及其中的所有对象与数据，且不可恢复。", dropDatabase)}
          loadPreview={() =>
            Promise.resolve([
              session.engine === "mysql"
                ? `DROP DATABASE \`${dropDatabase}\``
                : `DROP ${session.engine === "dameng" ? "SCHEMA" : "DATABASE"} "${dropDatabase.replace(/"/g, '""')}"`,
            ])
          }
          onApply={async () => {
            await api.ddlDropDatabase(session.id, dropDatabase, true);
            notify.success(session.engine === "dameng" ? tr("模式已删除") : tr("数据库已删除"), dropDatabase);
          }}
          onClose={() => setDropDatabase(null)}
          onDone={() => {
            loadDatabases(session.id).catch(() => {});
          }}
        />
      )}

      {session && dropTable && (
        <ConfirmSqlDialog
          open
          title={tr("删除表 · {0}", dropTable.table.name)}
          sessionId={session.id}
          warning={tr("将删除表 {0} 及其全部数据，且不可恢复。", dropTable.table.name)}
          loadPreview={() =>
            api.ddlPreview(session.id, dropTable.database, {
              type: "dropTable",
              schema: dropTable.table.schema ?? null,
              table: dropTable.table.name,
            })
          }
          onApply={async () => {
            await api.ddlApply(
              session.id,
              dropTable.database,
              {
                type: "dropTable",
                schema: dropTable.table.schema ?? null,
                table: dropTable.table.name,
              },
              true,
            );
            notify.success(tr("表已删除"), dropTable.table.name);
          }}
          onClose={() => setDropTable(null)}
          onDone={() => refreshTables(dropTable.database)}
        />
      )}
    </aside>
  );
}
