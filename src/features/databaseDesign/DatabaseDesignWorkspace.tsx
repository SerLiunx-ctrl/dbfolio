import { tr } from "../../i18n";
import { useEffect, useId, useRef, useState } from "react";
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Select, Spinner, Tab, TabList, Textarea,
} from "@fluentui/react-components";
import { AddRegular, ArrowImportRegular, CopyRegular, DeleteRegular, DocumentArrowDownRegular, PanelLeftContractRegular, SaveRegular, SparkleRegular } from "@fluentui/react-icons";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { api, normalizeError } from "../../ipc";
import type { SessionRecord } from "../../ipc/types";
import { confirmEdits, usePendingEdit } from "../../stores/useEditGuard";
import { useExplorerStore } from "../../stores/useExplorerStore";
import { useSessionStore } from "../../stores/useSessionStore";
import { useTabStore } from "../../stores/useTabStore";
import { generationApi, type Provider } from "../generation/model";
import { EnvironmentBadge } from "../sessions/EnvironmentBadge";
import { DesignImportDialog } from "./DesignImportDialog";
import { DesignMigrationReview, type MigrationTarget } from "./DesignMigrationReview";
import { DesignRelationDiagram } from "./DesignRelationDiagram";
import { DesignTableEditor, type DesignEditorLocation } from "./DesignTableEditor";
import {
  designApi, designEngines, importedDocument, newDesignTable, newDocument, persistDesign, readDesigns, toggleCandidateChange,
  type CandidateReview, type DesignDocument, type DesignEngine, type DesignPlan, type DesignPreview, type DesignTrial, type MigrationChange, type MigrationPreview,
} from "./model";
import "./database-design.css";

type Page = "requirement" | "tables" | "relations" | "sql" | "migration";
type TrialReview = { session: SessionRecord; design: DesignPlan; sql: string };
type MigrationEdit = { before: DesignPlan; after: string; undoLabel: string };

export function DatabaseDesignWorkspace({ tabId = "database-design" }: { tabId?: string } = {}) {
  const [document, setDocument] = useState(newDocument);
  const [savedDocument, setSavedDocument] = useState(document);
  const [items, setItems] = useState<DesignDocument[]>([]);
  const [libraryReady, setLibraryReady] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerId, setProviderId] = useState("");
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [providerError, setProviderError] = useState("");
  const [page, setPage] = useState<Page>("requirement");
  const [tableIndex, setTableIndex] = useState(0);
  const [editorTarget, setEditorTarget] = useState<DesignEditorLocation | null>(null);
  const [navigationCollapsed, setNavigationCollapsed] = useState(false);
  const navigationId = useId();
  const [sendCurrent, setSendCurrent] = useState(false);
  const [proposal, setProposal] = useState<{ design: DesignPlan; context: string } | null>(null);
  const [preview, setPreview] = useState<{ source: string; value: DesignPreview } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [finalComparison, setFinalComparison] = useState<{ source: string; value: MigrationPreview } | null>(null);
  const [candidateComparison, setCandidateComparison] = useState<{ source: string; value: CandidateReview } | null>(null);
  const [selectedChanges, setSelectedChanges] = useState<Set<string>>(new Set());
  const [lastMigrationEdit, setLastMigrationEdit] = useState<MigrationEdit | null>(null);
  const [migrationTarget, setMigrationTarget] = useState<MigrationTarget>("draft");
  const [sessionId, setSessionId] = useState("");
  const [trialReview, setTrialReview] = useState<TrialReview | null>(null);
  const [trial, setTrial] = useState<{ sessionId: string; design: string; value: DesignTrial } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState("");
  const actionRef = useRef("");
  const alive = useRef(true);
  const sessions = useSessionStore(state => state.sessions);
  const statuses = useSessionStore(state => state.statuses);
  const compatible = sessions.filter(session => session.engine === "mysql" && !session.readOnly && session.allowedDatabases == null);
  const target = compatible.find(session => session.id === sessionId && statuses[sessionId]?.connected);

  const { design, requirement, imported } = document;
  const provider = providers.find(item => item.id === providerId);
  const draftKey = JSON.stringify(design);
  const proposalKey = JSON.stringify([requirement, design]);
  const candidate = proposal?.context === proposalKey && (proposal.design.tables.length > 0 || imported && !proposal.design.questions?.length) ? proposal.design : null;
  const reviewTarget = migrationTarget === "candidate" && candidate ? "candidate" : "draft";
  const finalKey = (value: DesignPlan) => JSON.stringify([document.id, value]);
  const currentFinalKey = finalKey(design);
  const candidateKey = candidate ? JSON.stringify([document.id, proposalKey, candidate]) : null;
  const finalReview = finalComparison?.source === currentFinalKey ? finalComparison.value : null;
  const candidateReview = candidateComparison?.source === candidateKey ? candidateComparison.value : null;
  const undoEdit = lastMigrationEdit?.after === draftKey ? lastMigrationEdit : null;
  const sql = preview?.source === draftKey ? preview.value : null;
  const dirty = JSON.stringify(document) !== JSON.stringify(savedDocument);
  const busy = Boolean(action);
  const generationHint = loadingProviders ? tr("正在读取 AI 服务…") : !provider ? tr("选择或配置 AI 服务后可生成。") :
    !requirement.trim() ? tr("填写业务需求后可生成。") : imported && !sendCurrent ? tr("勾选发送当前表结构后可生成修改建议。") : "";

  const refreshLibrary = async () => {
    setLibraryError("");
    try {
      const saved = await readDesigns();
      if (alive.current) { setItems(saved); setLibraryReady(true); }
    } catch (e) {
      if (alive.current) { setLibraryError(normalizeError(e).message); setLibraryReady(false); }
    }
  };
  const refreshProviders = async () => {
    setLoadingProviders(true);
    setProviderError("");
    try {
      const available = await generationApi.providers();
      if (!alive.current) return;
      setProviders(available);
      setProviderId(previous => available.some(item => item.id === previous) ? previous : (available.find(item => item.isDefault) ?? available[0])?.id ?? "");
    } catch (e) {
      if (alive.current) setProviderError(normalizeError(e).message);
    } finally {
      if (alive.current) setLoadingProviders(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    void refreshLibrary();
    void refreshProviders();
    return () => { alive.current = false; };
  }, []);

  const modify = (patch: Partial<DesignDocument>) => {
    if (actionRef.current) return;
    setDocument(value => ({ ...value, ...patch }));
    setError("");
    setNotice("");
  };
  const modifyDesign = (next: DesignPlan) => {
    if (actionRef.current) return;
    setLastMigrationEdit(null);
    modify({ design: next });
  };
  const perform = async <T,>(label: string, task: () => Promise<T>): Promise<T | undefined> => {
    if (actionRef.current) return;
    actionRef.current = label;
    setAction(label);
    setError("");
    setNotice("");
    try { return await task(); }
    catch (e) { if (alive.current) setError(normalizeError(e).message); throw e; }
    finally { actionRef.current = ""; if (alive.current) setAction(""); }
  };
  const run = (label: string, task: () => Promise<void>) => { void perform(label, task).catch(() => {}); };
  const save = () => perform(tr("保存方案中"), async () => {
    if (!libraryReady) throw Error(tr("已保存方案尚未读取，请先重试读取"));
    if (!document.name.trim()) throw Error(tr("请输入方案名称"));
    const result = await persistDesign(document);
    if (!alive.current) return;
    setItems(result.items);
    setDocument(result.saved);
    setSavedDocument(result.saved);
    setNotice(tr("方案已保存到本地"));
  });
  const clearCandidate = () => {
    setProposal(null);
    setCandidateComparison(null);
    setSelectedChanges(new Set());
  };
  const clearDerivedState = () => {
    setPreview(null);
    clearCandidate();
    setFinalComparison(null);
    setLastMigrationEdit(null);
    setMigrationTarget("draft");
    setEditorTarget(null);
    setTrial(null);
    setTrialReview(null);
    setError("");
    setNotice("");
  };
  const discard = () => {
    setDocument(savedDocument);
    setTableIndex(0);
    clearDerivedState();
  };
  usePendingEdit({ tabId, sessionId: "", label: tr("AI 数据库设计方案"), local: true, save, discard, busy: () => Boolean(actionRef.current) }, dirty || busy);

  const openDocument = async (next: DesignDocument, newImport = false) => {
    if (actionRef.current || document.id === next.id || !await confirmEdits(entry => entry.tabId === tabId)) return;
    clearDerivedState();
    setDocument(next);
    setSavedDocument(newImport ? { ...newDocument(), id: next.id } : next);
    setTableIndex(0);
    setSendCurrent(false);
    setPage(!newImport && next.design.tables.length ? "tables" : "requirement");
  };
  const importStructure = async (sourceId: string, database: string) => {
    const source = await perform(tr("正在导入表结构"), () => designApi.importMysql(sourceId, database, tabId));
    if (!source || !alive.current) return;
    setImportOpen(false);
    await openDocument(importedDocument(source), true);
  };
  const openTable = (index: number, location: DesignEditorLocation | null = null) => {
    if (actionRef.current) return;
    setTableIndex(index);
    setEditorTarget(location);
    setPage("tables");
  };
  const addTable = () => {
    modifyDesign({ ...design, tables: [...design.tables, newDesignTable(design)] });
    openTable(design.tables.length);
  };
  const selectedTable = design.tables[tableIndex];
  const tableReferenced = Boolean(selectedTable && design.tables.some((table, index) => index !== tableIndex && table.foreignKeys.some(key => key.refTable === selectedTable.table)));
  const deleteTable = () => {
    if (!selectedTable || tableReferenced) return;
    const tables = design.tables.filter((_, index) => index !== tableIndex);
    modifyDesign({ ...design, tables });
    openTable(Math.max(0, Math.min(tableIndex, tables.length - 1)));
  };
  const generate = () => run(imported ? tr("AI 正在生成修改建议") : tr("AI 正在生成方案"), async () => {
    if (imported && !sendCurrent) return;
    const next = await designApi.generate(providerId, design.engine, requirement.trim(), sendCurrent ? design : null, tabId, Boolean(imported));
    if (alive.current) {
      clearCandidate();
      setProposal({ design: next, context: proposalKey });
    }
  });
  const adopt = () => {
    if (imported || !candidate || actionRef.current) return;
    modifyDesign(candidate);
    clearCandidate();
    openTable(0);
    setNotice(tr("已将候选方案加入草案"));
  };
  const compareMigration = (target: MigrationTarget, refresh = false) => {
    if (!imported || actionRef.current || (target === "candidate" && (!candidate || !candidateKey))) return;
    setMigrationTarget(target);
    if (target === "candidate" && candidate && candidateKey) {
      if (!refresh && candidateReview) return;
      setCandidateComparison(null);
      run(tr("正在比较 AI 本轮改动"), async () => {
        const result = await designApi.candidateReview(imported, design, candidate);
        if (!alive.current) return;
        const ready = new Set(result.changes.filter(change => change.status === "ready").map(change => change.id));
        setSelectedChanges(previous => new Set([...previous].filter(id => ready.has(id))));
        setCandidateComparison({ source: candidateKey, value: result });
      });
      return;
    }
    if (!refresh && finalReview) return;
    setFinalComparison(null);
    run(tr("正在比较最终迁移差异"), async () => {
      const result = await designApi.migration(imported, design);
      if (alive.current) setFinalComparison({ source: currentFinalKey, value: result });
    });
  };
  const replaceMigrationDraft = async (next: DesignPlan, message: string, undoLabel?: string) => {
    if (!imported || !alive.current) return;
    setDocument(value => ({ ...value, design: next }));
    setTableIndex(index => Math.min(index, Math.max(0, next.tables.length - 1)));
    setEditorTarget(null);
    clearCandidate();
    setLastMigrationEdit(undoLabel ? { before: design, after: JSON.stringify(next), undoLabel } : null);
    setNotice(message);
    setFinalComparison(null);
    setMigrationTarget("draft");
    setPage("migration");
    try {
      const result = await designApi.migration(imported, next);
      if (alive.current) setFinalComparison({ source: finalKey(next), value: result });
    } catch (e) {
      if (alive.current) setError(normalizeError(e).message);
    }
  };
  const adoptSelection = () => {
    if (!imported || !candidate || !candidateReview || !selectedChanges.size) return;
    const selectedIds = [...selectedChanges];
    run(tr("正在采用所选改动"), async () => {
      const next = await designApi.adoptCandidate(imported, design, candidate, selectedIds);
      await replaceMigrationDraft(next, tr("已采用 {0} 项改动，跳过 {1} 项。", selectedIds.length, candidateReview.changes.length - selectedIds.length), tr("撤销本次采用"));
    });
  };
  const tablePosition = (name: string) => {
    const exact = design.tables.findIndex(table => table.table === name);
    return exact >= 0 ? exact : design.tables.findIndex(table => table.table.toLowerCase() === name.toLowerCase());
  };
  const canLocate = (change: MigrationChange) => change.kind !== "changeDatabase" && tablePosition(change.table) >= 0;
  const locateChange = (change: MigrationChange) => {
    const index = tablePosition(change.table);
    if (index < 0) return;
    const kind = change.kind.toLowerCase();
    const location: DesignEditorLocation = {
      kind: kind.includes("foreignkey") ? "foreignKey" : kind.includes("index") ? "index" : kind.includes("column") ? "column" : "table",
      name: change.object ?? undefined,
    };
    openTable(index, location);
  };
  const canRestore = (change: MigrationChange) => {
    if (!imported || change.status !== "manual") return false;
    const current = design.tables.find(table => table.table === change.table);
    const original = imported.design.tables.find(table => table.table === change.table);
    if (!current || !original) return false;
    if (change.kind === "changeTableOptions") return true;
    const name = change.object;
    if (!name || !original.columns.some(column => column.name === name)) return false;
    if (change.kind === "modifyColumn") return current.columns.some(column => column.name === name);
    return change.kind === "dropColumn" && !current.columns.some(column => column.name.toLowerCase() === name.toLowerCase());
  };
  const restoreChange = (change: MigrationChange) => {
    if (!imported || !canRestore(change)) return;
    run(tr("正在恢复原定义"), async () => {
      const next = await designApi.restoreMigration(imported, design, change);
      await replaceMigrationDraft(next, tr("已恢复原定义。"), tr("撤销本次恢复"));
    });
  };
  const undoMigrationEdit = () => {
    if (!undoEdit) return;
    run(tr("正在撤销草案操作"), () => replaceMigrationDraft(undoEdit.before, tr("已撤销上次草案操作。")));
  };
  const previewSql = () => run(tr("正在校验表结构"), async () => {
    const value = await designApi.preview(design);
    if (alive.current) setPreview({ value, source: draftKey });
  });
  const switchPage = (next: Page) => {
    if (next !== "tables") setEditorTarget(null);
    setPage(next);
    if (next === "sql" && !sql && design.tables.length && !actionRef.current) previewSql();
    if (next === "migration") compareMigration(reviewTarget);
  };
  const copySql = (content: string | null | undefined) => run(tr("正在复制 SQL"), async () => {
    if (!content) return;
    await api.clipboardWriteText(content);
    if (alive.current) setNotice(tr("SQL 已复制"));
  });
  const exportSql = (content: string | null | undefined, isMigration = false) => run(tr("正在导出 SQL"), async () => {
    if (!content) return;
    const safeName = (design.database || "database_design").replace(/[<>:"/\\|?*]/g, "_");
    const path = await saveFileDialog({ defaultPath: `${safeName}${isMigration ? "-migration" : ""}.sql`, filters: [{ name: tr("SQL 文件"), extensions: ["sql"] }] });
    if (!path) return;
    const expected = await api.sqlFileRead(path);
    await api.sqlFileWrite(path, content, expected);
    if (alive.current) setNotice(tr("SQL 文件已导出"));
  });
  const startTrial = () => {
    const review = trialReview;
    if (!review || actionRef.current || !target || review.session.id !== target.id) return;
    setTrialReview(null);
    run(tr("正在试建并回读表结构"), async () => {
      const value = await designApi.trial(review.session.id, review.design, tabId);
      if (alive.current) setTrial({ value, sessionId: review.session.id, design: JSON.stringify(review.design) });
      // 试建结果已经独立回读验证，侧栏刷新失败时仍保留结果。
      await useExplorerStore.getState().loadDatabases(review.session.id).catch(() => {
        if (alive.current) setNotice(tr("试建已完成，可以在对象浏览器中刷新数据库列表"));
      });
    });
  };

  return <section className="dw-database-design" aria-label={tr("AI 数据库设计工作台")}>
    <header className="design-header">
      <Button size="small" appearance="subtle" icon={<PanelLeftContractRegular />} aria-label={navigationCollapsed ? tr("展开方案导航") : tr("收起方案导航")}
        title={navigationCollapsed ? tr("展开方案导航") : tr("收起方案导航")} aria-expanded={!navigationCollapsed} aria-controls={navigationId}
        onClick={() => setNavigationCollapsed(collapsed => !collapsed)} />
      <h2><SparkleRegular />{tr("AI 数据库设计")}</h2>
      <span className="design-muted">{designEngines[design.engine]} · {tr("{0} 张表", design.tables.length)}{imported ? tr(" · 迁移方案") : ""}{dirty ? tr(" · 未保存") : document.savedAt ? tr(" · 已保存") : ""}</span>
      <div className="design-spacer" />
      <Button size="small" icon={<ArrowImportRegular />} disabled={busy} onClick={() => { setError(""); setImportOpen(true); }}>{tr("导入 MySQL 结构")}</Button>
      <Button size="small" icon={<AddRegular />} disabled={busy} onClick={() => void openDocument(newDocument())}>{tr("新建方案")}</Button>
      <Button size="small" appearance="primary" icon={<SaveRegular />} disabled={busy || !libraryReady || !document.name.trim() || (!dirty && Boolean(document.savedAt))} onClick={() => void save().catch(() => {})}>{tr("保存方案")}</Button>
    </header>
    <div className={`design-workspace-body${navigationCollapsed ? " design-navigation-collapsed" : ""}`}>
      <aside className="design-sidebar" id={navigationId} hidden={navigationCollapsed}>
        <nav aria-label={tr("已保存方案")}>
          <h3>{tr("已保存方案")}</h3>
          {items.length === 0 && !libraryError && <p className="design-muted">{libraryReady ? tr("暂无已保存方案") : tr("正在读取方案…")}</p>}
          {libraryError && <><p className="design-muted" role="alert">{libraryError}</p><Button size="small" onClick={() => void refreshLibrary()}>{tr("重试读取方案")}</Button></>}
          {items.map(item => <button type="button" className="design-nav-item" aria-current={item.id === document.id ? "true" : undefined} key={item.id} disabled={busy} onClick={() => void openDocument(item)}>
            <strong>{item.name || tr("未命名方案")}</strong><small>{designEngines[item.design.engine]} · {tr("{0} 张表", item.design.tables.length)}{item.imported ? tr(" · 迁移") : ""}</small>
          </button>)}
        </nav>
        <nav aria-label={tr("方案中的表")}>
          <div className="design-sidebar-heading"><h3>{tr("方案中的表")}</h3><Button size="small" icon={<AddRegular />} appearance="subtle" title={tr("添加表")} aria-label={tr("添加表")} disabled={busy} onClick={addTable} /></div>
          {design.tables.map((table, index) => <button type="button" className="design-nav-item" aria-current={page === "tables" && tableIndex === index ? "true" : undefined} key={index} disabled={busy} onClick={() => openTable(index)}>
            <strong>{table.table || tr("未命名表 {0}", index + 1)}</strong><small>{tr("{0} 个字段", table.columns.length)}</small>
          </button>)}
        </nav>
      </aside>
      <div className="design-workspace-main">
        <TabList size="small" aria-label={tr("数据库设计步骤")} selectedValue={page} onTabSelect={(_, data) => switchPage(data.value as Page)}>
          <Tab value="requirement">{tr("需求与生成")}</Tab><Tab value="tables">{tr("表结构")}</Tab><Tab value="relations">{tr("关系图")}</Tab>
          {imported ? <Tab value="migration">{tr("迁移差异")}</Tab> : <Tab value="sql">{tr("SQL 预览")}</Tab>}
        </TabList>
        {action && <div className="design-status" role="status"><Spinner size="tiny" />{action}</div>}
        {notice && <p className="design-status" role="status">{notice}</p>}
        {error && <p className="design-error" role="alert">{error}</p>}
        <div className="design-content" aria-label={page === "requirement" ? tr("需求与生成") : page === "tables" ? tr("表结构") : page === "relations" ? tr("关系图") : page === "migration" ? tr("迁移差异") : tr("SQL 预览")}>
          {page === "requirement" && <>
            <div className="design-form-grid">
              <Field label={tr("方案名称")} required><Input placeholder={tr("订单管理数据库")} value={document.name} disabled={busy} onChange={(_, data) => modify({ name: data.value })} /></Field>
              <Field label={tr("数据库引擎")}><Select value={design.engine} disabled={busy || Boolean(imported) || Boolean(design.tables.length)} onChange={(_, data) => modifyDesign({ ...design, engine: data.value as DesignEngine })}>
                {Object.entries(designEngines).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select></Field>
              <Field label={tr("数据库名称")}><Input value={design.database} readOnly={Boolean(imported)} disabled={busy} onChange={(_, data) => modifyDesign({ ...design, database: data.value })} /></Field>
            </div>
            <Field label={tr("业务需求")}><Textarea value={requirement} disabled={busy} rows={5} resize="vertical"
              placeholder={imported ? tr("例如，为订单添加可空的配送备注，并补充按客户和时间查询订单的索引。") : tr("例如，设计用户、订单和订单明细，可按用户和时间查询订单，保留商品成交单价。")}
              onChange={(_, data) => modify({ requirement: data.value })} /></Field>
            <div className="design-actions">
              <Field label={tr("AI 服务")}><Select value={providerId} disabled={busy || loadingProviders} onChange={(_, data) => setProviderId(data.value)}>
                <option value="">{tr("选择 AI 服务")}</option>{providers.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}
              </Select></Field>
              <Button size="small" disabled={busy || loadingProviders} onClick={() => void refreshProviders()}>{tr("刷新服务")}</Button>
              <Button size="small" disabled={busy} onClick={() => window.dispatchEvent(new CustomEvent("dw:settings", { detail: { category: "ai" } }))}>{tr("配置 AI 服务")}</Button>
              {(imported || design.tables.length > 0) && <Checkbox label={tr("将当前表结构发给 AI")} checked={sendCurrent} disabled={busy} onChange={(_, data) => setSendCurrent(data.checked === true)} />}
            </div>
            {providerError && <p className="design-error" role="alert">{providerError}</p>}
            <div className="design-actions">
              <Button size="small" appearance="primary" icon={<SparkleRegular />} disabled={busy || !provider || !requirement.trim() || Boolean(imported && !sendCurrent)} onClick={generate}>{imported ? tr("生成修改建议") : tr("生成设计方案")}</Button>
              <Button size="small" icon={<AddRegular />} disabled={busy} onClick={addTable}>{tr("手动添加表")}</Button>
              {!busy && generationHint && <span className="design-muted">{generationHint}</span>}
            </div>
            {provider && <details className="design-disclosure"><summary>{tr("查看 AI 请求范围")}</summary><p>{sendCurrent && (imported || design.tables.length) ? tr("发送到 {0}。内容为上方需求和 {1} 方言，以及当前方案结构。", provider.name, designEngines[design.engine]) : tr("发送到 {0}。内容为上方需求和 {1} 方言。", provider.name, designEngines[design.engine])}</p>{sendCurrent && (imported || design.tables.length > 0) && <pre>{JSON.stringify(design, null, 2)}</pre>}</details>}
            {proposal && <section className="design-proposal" aria-label={tr("AI 候选方案")}>
              <h3>{imported ? tr("AI 修改候选") : tr("AI 候选方案")} · {tr("{0} 张表", proposal.design.tables.length)}</h3>
              <p className="design-muted">{proposal.context !== proposalKey ? tr("需求或草案已更新，请重新生成候选。") : imported ? tr("审阅候选相对当前草案的改动，选择要采用的项目。") : tr("采用后可继续编辑表结构。")}</p>
              {!!proposal.design.questions?.length && <><h4>{tr("待确认问题")}</h4><ul>{proposal.design.questions.map((question, index) => <li key={index}>{question}</li>)}</ul><p className="design-muted">{tr("可补充到上方需求后重新生成。")}</p></>}
              {!!proposal.design.assumptions.length && <><h4>{tr("设计假设")}</h4><ul>{proposal.design.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul></>}
              {!!proposal.design.tables.length && <ul className="design-proposal-tables">{proposal.design.tables.map((table, index) => <li key={index}>
                <details><summary><strong>{table.table}</strong> <span>{tr("{0} 个字段 · {1} 个外键", table.columns.length, table.foreignKeys.length)}</span></summary>
                  <ul>{table.columns.map(column => <li key={column.id}>{column.name} · {column.dataType}{column.primaryKey ? tr(" · 主键") : ""}</li>)}</ul>
                </details>
              </li>)}</ul>}
              <div className="design-actions"><Button size="small" appearance="primary" disabled={busy || !candidate} onClick={imported ? () => { setPage("migration"); compareMigration("candidate"); } : adopt}>{imported ? tr("审阅候选差异") : design.tables.length ? tr("以候选替换草案") : tr("采用到草案")}</Button><Button size="small" disabled={busy} onClick={clearCandidate}>{tr("丢弃候选")}</Button></div>
            </section>}
            {!proposal && (!!design.assumptions.length || !!design.questions?.length) && <details className="design-disclosure"><summary>{tr("方案假设与待确认问题")}</summary><ul>{[...design.assumptions, ...(design.questions ?? [])].map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
          </>}
          {page === "tables" && <>
            <div className="design-actions"><Button size="small" icon={<AddRegular />} disabled={busy} onClick={addTable}>{tr("添加表")}</Button>{selectedTable && <span title={tableReferenced ? tr("先移除其他表对本表的引用") : undefined}><Button size="small" icon={<DeleteRegular />} disabled={busy || tableReferenced} onClick={deleteTable}>{tr("删除当前表")}</Button></span>}</div>
            {selectedTable ? <DesignTableEditor plan={design} index={tableIndex} disabled={busy} onChange={modifyDesign} focusTarget={editorTarget} /> : <p className="design-muted">{tr("添加表或采用 AI 生成的方案。")}</p>}
          </>}
          {page === "relations" && <DesignRelationDiagram plan={design} onOpenTable={busy ? undefined : index => openTable(index, { kind: "table" })} />}
          {page === "migration" && imported && <DesignMigrationReview imported={imported} finalReview={finalReview} candidateReview={candidateReview} proposal={candidate}
            target={reviewTarget} busy={busy} selected={selectedChanges} undoLabel={undoEdit?.undoLabel} select={compareMigration}
            compare={() => compareMigration(reviewTarget, true)} adopt={adoptSelection} undo={undoMigrationEdit}
            toggle={(id, checked) => {
              if (candidateReview) setSelectedChanges(previous => toggleCandidateChange(candidateReview.changes, previous, id, checked));
            }} canLocate={canLocate} locate={locateChange} canRestore={canRestore} restore={restoreChange}
            copy={() => copySql(finalReview?.sql)} exportSql={() => exportSql(finalReview?.sql, true)} />}
          {page === "sql" && !imported && <>
            <div className="design-actions">
              <Button size="small" disabled={busy || !design.tables.length} onClick={previewSql}>{tr("重新预览")}</Button>
              <Button size="small" icon={<CopyRegular />} disabled={busy || !sql} onClick={() => copySql(sql?.sql)}>{tr("复制 SQL")}</Button>
              <Button size="small" icon={<DocumentArrowDownRegular />} disabled={busy || !sql} onClick={() => exportSql(sql?.sql)}>{tr("导出 SQL")}</Button>
              {sql && <span className="design-muted">{sql.statements}{tr(" 条语句")}</span>}
            </div>
            {sql ? <pre className="design-sql" tabIndex={0} aria-label={tr("待执行 SQL 预览")}>{sql.sql}</pre> : !busy && <p className="design-muted">{design.tables.length ? tr("校验通过后可查看和导出当前草案的 SQL。") : tr("添加表后可生成 SQL。")}</p>}
            <section className="design-trial" aria-label={tr("试建与核对")}>
              <h3>{tr("试建与核对")}</h3>
              {design.engine === "mysql" ? <>
                <div className="design-actions"><Field label={tr("MySQL 会话")}><Select value={sessionId} disabled={busy} onChange={(_, data) => setSessionId(data.value)}>
                  <option value="">{tr("选择已连接的 MySQL 会话")}</option>{compatible.map(item => <option key={item.id} value={item.id} disabled={!statuses[item.id]?.connected}>{item.name}{statuses[item.id]?.connected ? "" : tr("（未连接）")}</option>)}
                </Select></Field><Button size="small" appearance="primary" disabled={busy || !sql || !target} onClick={() => { if (target && sql) setTrialReview({ session: target, design, sql: sql.sql }); }}>{tr("试建新库")}</Button></div>
                <p className="design-muted">{tr("试建需要有建库权限的已连接 MySQL 会话。创建的独立数据库可在对象浏览器中核对。")}</p>
              </> : <p className="design-muted">{designEngines[design.engine]}{tr(" 支持设计、校验和导出 SQL。试建目前支持 MySQL。")}</p>}
              {trial && <div className="design-trial-result" role="status">
                <strong>{tr("试建成功 · ")}{trial.value.database}</strong>
                <span>{tr("{0} 张表 · {1} 个外键已回读核对", trial.value.tables.length, trial.value.foreignKeyCount)}</span>
                {draftKey !== trial.design && <span className="design-muted">{tr("此结果对应先前试建的草案。")}</span>}
                <div className="design-actions">{trial.value.tables.map(table => <Button size="small" key={table} disabled={!statuses[trial.sessionId]?.connected} onClick={() => {
                  useSessionStore.getState().setActiveSession(trial.sessionId);
                  useTabStore.getState().openTable({ sessionId: trial.sessionId, database: trial.value.database, schema: null, table }, "structure");
                }}>{table}</Button>)}</div>
              </div>}
            </section>
          </>}
        </div>
      </div>
    </div>
    {importOpen && <DesignImportDialog busy={busy} close={() => setImportOpen(false)} onImport={importStructure} />}
    <Dialog open={Boolean(trialReview)} onOpenChange={(_, data) => { if (!data.open && !busy) setTrialReview(null); }}>
      <DialogSurface className="design-trial-dialog"><DialogBody>
        <DialogTitle>{tr("在 MySQL 新库试建")}</DialogTitle>
        <DialogContent>{trialReview && <>
          <p>{tr("目标会话为 ")}<strong>{trialReview.session.name}</strong>{trialReview.session.host && tr("（{0}:{1}）", trialReview.session.host, trialReview.session.port ?? 3306)} <EnvironmentBadge sessionId={trialReview.session.id} /></p>
          <p>{tr("试建会在独立的新数据库中执行。系统在执行时将下方脚本中的库名替换为分配的新库名。")}</p>
          <pre className="design-sql" tabIndex={0} aria-label={tr("试建 SQL 预览")}>{trialReview.sql}</pre>
        </>}</DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setTrialReview(null)}>{tr("取消")}</Button><Button appearance="primary" disabled={busy || !target || target.id !== trialReview?.session.id} onClick={startTrial}>{tr("确认试建")}</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
