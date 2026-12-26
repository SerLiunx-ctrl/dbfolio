import { tr } from "../../i18n";
import { Button, Dropdown, Input, Option, Spinner, tokens } from "@fluentui/react-components";
import { SearchRegular, StarRegular, TargetRegular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { api } from "../../ipc";
import type { DatabaseMeta, TableRef } from "../../ipc/types";
import { useNotify } from "../../app/toast";
import { tablesKey, useExplorerStore } from "../../stores/useExplorerStore";
import { useTabStore } from "../../stores/useTabStore";
import { favoriteId, useObjectPreferences, type FavoriteObject } from "../../stores/useObjectPreferences";
import { useObjectNavigation } from "../../stores/useObjectNavigation";
import { FavoriteButton } from "./FavoriteButton";

interface Props {
  sessionId: string;
  redis: boolean;
  databases: readonly DatabaseMeta[];
  preferredDatabase?: string;
  visibilityControl?: ReactNode;
  onLocate: (database: string, table: TableRef) => void;
}

interface SearchObject {
  database: string;
  table: TableRef;
}

const objectKey = ({ database, table }: SearchObject) => JSON.stringify([database, table.schema ?? null, table.name]);
const qualifiedName = ({ database, table }: SearchObject) => [database, table.schema, table.name].filter(Boolean).join(".");

export function ObjectFinder({ sessionId, redis, databases, preferredDatabase, visibilityControl, onLocate }: Props) {
  const notify = useNotify();
  const tables = useExplorerStore(state => state.tables);
  const favorites = useObjectPreferences(state => state.favorites);
  const [scope, setScope] = useState("current");
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [directory, setDirectory] = useState<{ key: string; failed: number }>();
  const [retry, setRetry] = useState(0);
  const [fields, setFields] = useState<{ key: string; matches: Record<string, string[]> }>();
  const [fieldSearchKey, setFieldSearchKey] = useState<string>();
  const fieldVersion = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);

  const sessionFavorites = favorites.filter(item => item.sessionId === sessionId);
  const currentDatabase = databases.find(item => item.name === preferredDatabase) ?? databases[0];
  const selectedDatabase = databases.find(item => scope === JSON.stringify(item.name));
  const scopeValue = selectedDatabase || scope === "all" ? scope : "current";
  const singleDatabase = scopeValue === "all" ? undefined : selectedDatabase ?? currentDatabase;
  const scopeNames = useMemo(() => {
    if (scopeValue === "all") return databases.map(item => item.name);
    return singleDatabase ? [singleDatabase.name] : [];
  }, [scopeValue, databases, singleDatabase]);

  const search = query.trim().toLowerCase();
  const directoryKey = !redis && search && scopeNames.length ? JSON.stringify([sessionId, scopeNames, retry]) : "";
  const directoryBusy = Boolean(directoryKey) && directory?.key !== directoryKey;
  const fieldKey = JSON.stringify([directoryKey, search]);
  const fieldsBusy = fieldSearchKey === fieldKey;
  const fieldMatches = fields?.key === fieldKey ? fields.matches : undefined;

  useEffect(() => {
    if (!directoryKey) return;
    let active = true;
    let cursor = 0;
    let failed = 0;
    const load = async () => {
      while (active && cursor < scopeNames.length) {
        const database = scopeNames[cursor++];
        const explorer = useExplorerStore.getState();
        if (explorer.tables[tablesKey(sessionId, database)]) continue;
        try {
          await explorer.loadTables(sessionId, database);
        } catch {
          failed++;
        }
      }
    };
    void Promise.all([load(), load()]).then(() => {
      if (active) setDirectory({ key: directoryKey, failed });
    });
    return () => { active = false; };
  }, [directoryKey, scopeNames, sessionId]);

  useEffect(() => {
    setFieldSearchKey(undefined);
    setFields(undefined);
    return () => { fieldVersion.current++; };
  }, [fieldKey]);

  const objects = useMemo(() => search ? scopeNames.flatMap(database =>
    (tables[tablesKey(sessionId, database)] ?? []).map(table => ({ database, table })),
  ) : [], [search, scopeNames, tables]);
  const matches = useMemo(() => objects.filter(item =>
    [qualifiedName(item), item.table.comment].some(value => value?.toLowerCase().includes(search)) ||
    Boolean(fieldMatches?.[objectKey(item)]),
  ), [objects, search, fieldMatches]);

  const openFavorite = (item: FavoriteObject) => {
    const tabs = useTabStore.getState();
    if (item.kind === "table") {
      const table = tables[tablesKey(sessionId, item.database)]?.find(table =>
        table.name === item.name && (table.schema ?? null) === (item.schema ?? null),
      );
      tabs.openTable({ sessionId, database: item.database, table: item.name, schema: item.schema, objectKind: table?.kind });
    } else {
      tabs.openRedis(sessionId, item.database, item.database);
      const tabId = useTabStore.getState().activeId;
      if (tabId) useObjectNavigation.setState({ request: { tabId, key: item.name } });
    }
  };

  const openResult = ({ database, table }: SearchObject) => {
    useTabStore.getState().openTable({ sessionId, database, table: table.name, schema: table.schema, objectKind: table.kind });
  };

  const searchFields = async () => {
    const version = ++fieldVersion.current;
    setFieldSearchKey(fieldKey);
    setFields(undefined);
    const found: Record<string, string[]> = {};
    let cursor = 0;
    let failed = 0;
    const load = async () => {
      while (cursor < objects.length && version === fieldVersion.current) {
        const item = objects[cursor++];
        try {
          const detail = await api.tableDetail(sessionId, item.database, item.table.name, item.table.schema);
          const columns = detail.columns.filter(column =>
            [column.name, column.comment].some(value => value?.toLowerCase().includes(search)),
          );
          if (columns.length) found[objectKey(item)] = columns.map(column => column.name);
        } catch {
          failed++;
        }
      }
    };
    await Promise.all([load(), load()]);
    if (version !== fieldVersion.current) return;
    setFields({ key: fieldKey, matches: found });
    setFieldSearchKey(undefined);
    if (failed) notify.error(tr("有 ") + failed + tr(" 个对象的字段读取失败，搜索结果不完整。"), tr("字段搜索部分失败"));
  };

  const resetSearch = () => {
    setQuery("");
    input.current?.focus();
  };

  const navigateResults = (event: KeyboardEvent, index: number) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Escape" && search) {
      event.preventDefault();
      event.stopPropagation();
      resetSearch();
    } else if (event.key === "Enter" && matches.length && (index === -1 || (event.target instanceof HTMLElement && event.target.matches(".dw-object-search-open")))) {
      event.preventDefault();
      openResult(matches[Math.max(0, index)]);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length) {
      event.preventDefault();
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0 && index >= 0) input.current?.focus();
      else results.current?.querySelectorAll<HTMLButtonElement>(".dw-object-search-open")[index < 0 && next < 0 ? matches.length - 1 : next]?.focus();
    }
  };

  return <div className="dw-object-finder">
    <div className="dw-object-finder-row">
      <Button appearance="subtle" size="small" icon={<StarRegular />} aria-expanded={favoritesOpen} onClick={() => setFavoritesOpen(value => !value)}>
        {sessionFavorites.length ? tr("收藏 · ") + sessionFavorites.length : tr("收藏")}
      </Button>
      {redis && visibilityControl}
    </div>
    {favoritesOpen && <div className="dw-object-favorites">
      {sessionFavorites.length ? sessionFavorites.map(item => {
        const name = [item.database, item.schema, item.name].filter(Boolean).join(".");
        return <div key={favoriteId(item)} className="dw-object-finder-row">
          <Button appearance="subtle" size="small" className="dw-object-search-open" title={name} onClick={() => openFavorite(item)}>
            <span className="dw-object-ellipsis">{name}</span>
          </Button>
          <FavoriteButton item={item} />
        </div>;
      }) : <span style={{ fontSize: 12, color: tokens.colorNeutralForeground3 }}>{tr("悬停对象并点击星标，即可添加收藏。")}</span>}
    </div>}
    {!redis && <>
      <div className="dw-object-finder-row">
        <Input ref={input} size="small" className="dw-object-search-input" contentBefore={<SearchRegular />}
          aria-label={tr("搜索表名或注释")} placeholder={tr("搜索表名 / 注释")} value={query}
          onChange={(_, data) => setQuery(data.value)} onKeyDown={event => navigateResults(event, -1)} />
        {visibilityControl}
      </div>
      {search && <div className="dw-object-finder-row">
        <span className="dw-object-search-note">{tr("搜索范围")}</span>
        <Dropdown size="small" className="dw-object-search-scope" aria-label={tr("搜索范围")}
          placeholder={tr("暂无可见数据库")} disabled={!databases.length}
          value={databases.length ? (scopeValue === "all" ? tr("当前会话的可见数据库") : selectedDatabase?.name ?? tr("当前数据库 · ") + currentDatabase?.name) : undefined}
          selectedOptions={[scopeValue]} onOptionSelect={(_, data) => setScope(data.optionValue ?? "current")}>
          <Option value="current">{currentDatabase ? tr("当前数据库 · ") + currentDatabase.name : tr("当前数据库")}</Option>
          <Option value="all">{tr("当前会话的可见数据库")}</Option>
          {databases.map(item => <Option value={JSON.stringify(item.name)} key={item.name}>{item.name}</Option>)}
        </Dropdown>
      </div>}
      {search && scopeNames.length > 0 && <>
        <div className="dw-object-search-status">
          <Button size="small" disabled={directoryBusy || fieldsBusy || !objects.length} onClick={() => void searchFields()}>{tr("同时搜索字段")}</Button>
          {directoryBusy || fieldsBusy ? <Spinner size="tiny" label={fieldsBusy ? tr("搜索字段…") : tr("加载对象…")} /> :
            <span className="dw-object-search-note" role="status">{matches.length}{tr(" 个匹配")}{fieldMatches ? tr("（含字段）") : ""}</span>}
        </div>
        {directory?.key === directoryKey && directory.failed > 0 && <div className="dw-object-search-status">
          <span className="dw-object-search-note" role="status">{directory.failed}{tr(" 个数据库读取失败")}</span>
          <Button size="small" appearance="subtle" onClick={() => setRetry(value => value + 1)}>{tr("重试")}</Button>
        </div>}
        {matches.length > 0 && <ul ref={results} className="dw-object-search-results" aria-label={tr("对象搜索结果")}>
          {matches.map((item, index) => {
            const { database, table } = item;
            const name = qualifiedName(item);
            const scopeLabel = [database, table.schema].filter(Boolean).join(".");
            const fieldsLabel = fieldMatches?.[objectKey(item)]?.join(", ");
            return <li key={objectKey(item)} className="dw-object-finder-row" onKeyDown={event => navigateResults(event, index)}>
              <Button appearance="subtle" size="small" className="dw-object-search-open" aria-label={tr("打开 ") + name}
                title={[name, table.comment, fieldsLabel].filter(Boolean).join(" · ")} onClick={() => openResult(item)}>
                <span className="dw-object-search-label">
                  <span className="dw-object-ellipsis">{table.name}</span>
                  <span className="dw-object-ellipsis dw-object-search-note">{fieldsLabel ? scopeLabel + " · " + fieldsLabel : scopeLabel}</span>
                </span>
              </Button>
              <Button appearance="subtle" size="small" className="dw-object-search-locate" icon={<TargetRegular />}
                aria-label={tr("在对象树中定位 ") + name} title={tr("在对象树中定位")}
                onClick={() => { setQuery(""); onLocate(database, table); }} />
              <FavoriteButton item={{ sessionId, database, schema: table.schema, kind: "table", name: table.name }} />
            </li>;
          })}
        </ul>}
      </>}
    </>}
  </div>;
}
