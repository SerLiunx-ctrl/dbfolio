import { useEffect, useRef, useState } from "react";
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Select, Spinner, Tab, TabList, Textarea,
} from "@fluentui/react-components";
import { AddRegular, ArrowImportRegular, CopyRegular, DeleteRegular, DocumentArrowDownRegular, SaveRegular, SparkleRegular } from "@fluentui/react-icons";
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
import { DesignTableEditor } from "./DesignTableEditor";
import {
  designApi, designEngines, importedDocument, newDesignTable, newDocument, persistDesign, readDesigns,
  type DesignDocument, type DesignEngine, type DesignPlan, type DesignPreview, type DesignTrial, type MigrationPreview,
} from "./model";
import "./database-design.css";

type Page = "requirement" | "tables" | "relations" | "sql" | "migration";
type TrialReview = { session: SessionRecord; design: DesignPlan; sql: string };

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
  const [sendCurrent, setSendCurrent] = useState(false);
  const [proposal, setProposal] = useState<{ design: DesignPlan; context: string } | null>(null);
  const [preview, setPreview] = useState<{ source: string; value: DesignPreview } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [migration, setMigration] = useState<{ source: string; value: MigrationPreview } | null>(null);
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
  const comparisonKey = (target: MigrationTarget, value: DesignPlan) => JSON.stringify([document.id, target, value]);
  const currentReviewKey = comparisonKey(reviewTarget, reviewTarget === "candidate" && candidate ? candidate : design);
  const review = migration?.source === currentReviewKey ? migration.value : null;
  const sql = preview?.source === draftKey ? preview.value : null;
  const dirty = JSON.stringify(document) !== JSON.stringify(savedDocument);
  const busy = Boolean(action);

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
  const modifyDesign = (next: DesignPlan) => modify({ design: next });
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
  const save = () => perform("保存方案中", async () => {
    if (!libraryReady) throw Error("已保存方案尚未读取，请先重试读取");
    if (!document.name.trim()) throw Error("请输入方案名称");
    const result = await persistDesign(document);
    if (!alive.current) return;
    setItems(result.items);
    setDocument(result.saved);
    setSavedDocument(result.saved);
    setNotice("方案已保存到本地");
  });
  const clearDerivedState = () => {
    setPreview(null);
    setProposal(null);
    setMigration(null);
    setMigrationTarget("draft");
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
  usePendingEdit({ tabId, sessionId: "", label: "AI 数据库设计方案", local: true, save, discard, busy: () => Boolean(actionRef.current) }, dirty || busy);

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
    const source = await perform("正在导入表结构", () => designApi.importMysql(sourceId, database, tabId));
    if (!source || !alive.current) return;
    setImportOpen(false);
    await openDocument(importedDocument(source), true);
  };
  const addTable = () => {
    modifyDesign({ ...design, tables: [...design.tables, newDesignTable(design)] });
    setTableIndex(design.tables.length);
    setPage("tables");
  };
  const selectedTable = design.tables[tableIndex];
  const tableReferenced = Boolean(selectedTable && design.tables.some((table, index) => index !== tableIndex && table.foreignKeys.some(key => key.refTable === selectedTable.table)));
  const deleteTable = () => {
    if (!selectedTable || tableReferenced) return;
    const tables = design.tables.filter((_, index) => index !== tableIndex);
    modifyDesign({ ...design, tables });
    setTableIndex(Math.max(0, Math.min(tableIndex, tables.length - 1)));
  };
  const generate = () => run(imported ? "AI 正在生成修改建议" : "AI 正在生成方案", async () => {
    if (imported && !sendCurrent) return;
    const next = await designApi.generate(providerId, design.engine, requirement.trim(), sendCurrent ? design : null, tabId, Boolean(imported));
    if (alive.current) setProposal({ design: next, context: proposalKey });
  });
  const adopt = () => {
    if (!candidate || actionRef.current) return;
    if (imported) {
      if (migration?.source !== comparisonKey("candidate", candidate)) return;
      setMigration({ source: comparisonKey("draft", candidate), value: migration.value });
      setMigrationTarget("draft");
    }
    modifyDesign(candidate);
    setProposal(null);
    setTableIndex(0);
    setPage(imported ? "migration" : "tables");
    setNotice(imported ? "已采用修改候选" : "已将候选方案加入草案");
  };
  const compareMigration = (target: MigrationTarget, refresh = false) => {
    if (!imported || actionRef.current || (target === "candidate" && !candidate)) return;
    const value = target === "candidate" && candidate ? candidate : design;
    const source = comparisonKey(target, value);
    setMigrationTarget(target);
    if (!refresh && migration?.source === source) return;
    setMigration(null);
    run("正在比较迁移差异", async () => {
      const result = await designApi.migration(imported, value);
      if (alive.current) setMigration({ source, value: result });
    });
  };
  const previewSql = () => run("正在校验表结构", async () => {
    const value = await designApi.preview(design);
    if (alive.current) setPreview({ value, source: draftKey });
  });
  const switchPage = (next: Page) => {
    setPage(next);
    if (next === "sql" && !sql && design.tables.length && !actionRef.current) previewSql();
    if (next === "migration") compareMigration(reviewTarget);
  };
  const copySql = (content: string | null | undefined) => run("正在复制 SQL", async () => {
    if (!content) return;
    await api.clipboardWriteText(content);
    if (alive.current) setNotice("SQL 已复制");
  });
  const exportSql = (content: string | null | undefined, isMigration = false) => run("正在导出 SQL", async () => {
    if (!content) return;
    const safeName = (design.database || "database_design").replace(/[<>:"/\\|?*]/g, "_");
    const path = await saveFileDialog({ defaultPath: `${safeName}${isMigration ? "-migration" : ""}.sql`, filters: [{ name: "SQL 文件", extensions: ["sql"] }] });
    if (!path) return;
    const expected = await api.sqlFileRead(path);
    await api.sqlFileWrite(path, content, expected);
    if (alive.current) setNotice("SQL 文件已导出");
  });
  const startTrial = () => {
    const review = trialReview;
    if (!review || actionRef.current || !target || review.session.id !== target.id) return;
    setTrialReview(null);
    run("正在试建并回读表结构", async () => {
      const value = await designApi.trial(review.session.id, review.design, tabId);
      if (alive.current) setTrial({ value, sessionId: review.session.id, design: JSON.stringify(review.design) });
      // 试建结果已经独立回读验证，侧栏刷新失败时仍保留结果。
      await useExplorerStore.getState().loadDatabases(review.session.id).catch(() => {
        if (alive.current) setNotice("试建已完成，可以在对象浏览器中刷新数据库列表");
      });
    });
  };

  return <section className="dw-database-design" aria-label="AI 数据库设计工作台">
    <header className="design-header">
      <h2><SparkleRegular />AI 数据库设计</h2>
      <span className="design-muted">{designEngines[design.engine]} · {design.tables.length} 张表{imported ? " · 迁移方案" : ""}{dirty ? " · 未保存" : document.savedAt ? " · 已保存" : ""}</span>
      <div className="design-spacer" />
      <Button size="small" icon={<ArrowImportRegular />} disabled={busy} onClick={() => { setError(""); setImportOpen(true); }}>导入 MySQL 结构</Button>
      <Button size="small" icon={<AddRegular />} disabled={busy} onClick={() => void openDocument(newDocument())}>新建方案</Button>
      <Button size="small" appearance="primary" icon={<SaveRegular />} disabled={busy || !libraryReady || !document.name.trim() || (!dirty && Boolean(document.savedAt))} onClick={() => void save().catch(() => {})}>保存方案</Button>
    </header>
    <div className="design-workspace-body">
      <aside className="design-sidebar">
        <nav aria-label="已保存方案">
          <h3>已保存方案</h3>
          {items.length === 0 && !libraryError && <p className="design-muted">{libraryReady ? "暂无已保存方案" : "正在读取方案…"}</p>}
          {libraryError && <><p className="design-muted" role="alert">{libraryError}</p><Button size="small" onClick={() => void refreshLibrary()}>重试读取方案</Button></>}
          {items.map(item => <button type="button" className="design-nav-item" aria-current={item.id === document.id ? "true" : undefined} key={item.id} disabled={busy} onClick={() => void openDocument(item)}>
            <strong>{item.name || "未命名方案"}</strong><small>{designEngines[item.design.engine]} · {item.design.tables.length} 张表{item.imported ? " · 迁移" : ""}</small>
          </button>)}
        </nav>
        <nav aria-label="方案中的表">
          <div className="design-sidebar-heading"><h3>方案中的表</h3><Button size="small" icon={<AddRegular />} appearance="subtle" title="添加表" aria-label="添加表" disabled={busy} onClick={addTable} /></div>
          {design.tables.map((table, index) => <button type="button" className="design-nav-item" aria-current={page === "tables" && tableIndex === index ? "true" : undefined} key={index} disabled={busy} onClick={() => { setTableIndex(index); setPage("tables"); }}>
            <strong>{table.table || `未命名表 ${index + 1}`}</strong><small>{table.columns.length} 个字段</small>
          </button>)}
        </nav>
      </aside>
      <div className="design-workspace-main">
        <TabList size="small" aria-label="数据库设计步骤" selectedValue={page} onTabSelect={(_, data) => switchPage(data.value as Page)}>
          <Tab value="requirement">需求与生成</Tab><Tab value="tables">表结构</Tab><Tab value="relations">关系图</Tab>
          {imported ? <Tab value="migration">迁移差异</Tab> : <Tab value="sql">SQL 预览</Tab>}
        </TabList>
        {action && <div className="design-status" role="status"><Spinner size="tiny" />{action}</div>}
        {notice && <p className="design-status" role="status">{notice}</p>}
        {error && <p className="design-error" role="alert">{error}</p>}
        <div className="design-content" aria-label={page === "requirement" ? "需求与生成" : page === "tables" ? "表结构" : page === "relations" ? "关系图" : page === "migration" ? "迁移差异" : "SQL 预览"}>
          {page === "requirement" && <>
            <div className="design-form-grid">
              <Field label="方案名称" required><Input placeholder="订单管理数据库" value={document.name} disabled={busy} onChange={(_, data) => modify({ name: data.value })} /></Field>
              <Field label="数据库引擎"><Select value={design.engine} disabled={busy || Boolean(imported) || Boolean(design.tables.length)} onChange={(_, data) => modifyDesign({ ...design, engine: data.value as DesignEngine })}>
                {Object.entries(designEngines).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select></Field>
              <Field label="数据库名称"><Input value={design.database} readOnly={Boolean(imported)} disabled={busy} onChange={(_, data) => modifyDesign({ ...design, database: data.value })} /></Field>
            </div>
            <Field label="业务需求"><Textarea value={requirement} disabled={busy} rows={5} resize="vertical"
              placeholder={imported ? "例如，为订单添加可空的配送备注，并补充按客户和时间查询订单的索引。" : "例如，设计用户、订单和订单明细，可按用户和时间查询订单，保留商品成交单价。"}
              onChange={(_, data) => modify({ requirement: data.value })} /></Field>
            <div className="design-actions">
              <Field label="AI 服务"><Select value={providerId} disabled={busy || loadingProviders} onChange={(_, data) => setProviderId(data.value)}>
                <option value="">选择 AI 服务</option>{providers.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}
              </Select></Field>
              <Button size="small" disabled={busy || loadingProviders} onClick={() => void refreshProviders()}>刷新服务</Button>
              <Button size="small" disabled={busy} onClick={() => window.dispatchEvent(new CustomEvent("dw:settings", { detail: { category: "ai" } }))}>配置 AI 服务</Button>
              {(imported || design.tables.length > 0) && <Checkbox label="将当前表结构发给 AI" checked={sendCurrent} disabled={busy} onChange={(_, data) => setSendCurrent(data.checked === true)} />}
            </div>
            {providerError && <p className="design-error" role="alert">{providerError}</p>}
            <div className="design-actions">
              <Button size="small" appearance="primary" icon={<SparkleRegular />} disabled={busy || !provider || !requirement.trim() || Boolean(imported && !sendCurrent)} onClick={generate}>{imported ? "生成修改建议" : "生成设计方案"}</Button>
              <Button size="small" icon={<AddRegular />} disabled={busy} onClick={addTable}>手动添加表</Button>
            </div>
            {provider && <details className="design-disclosure"><summary>查看 AI 请求范围</summary><p>发送到 {provider.name}。内容为上方需求和 {designEngines[design.engine]} 方言{sendCurrent && (imported || design.tables.length) ? "，以及当前方案结构" : ""}。</p>{sendCurrent && (imported || design.tables.length > 0) && <pre>{JSON.stringify(design, null, 2)}</pre>}</details>}
            {proposal && <section className="design-proposal" aria-label="AI 候选方案">
              <h3>{imported ? "AI 修改候选" : "AI 候选方案"} · {proposal.design.tables.length} 张表</h3>
              <p className="design-muted">{proposal.context !== proposalKey ? "需求或草案已更新，请重新生成候选。" : imported ? "比较原始结构与修改候选后可采用。" : "采用后可继续编辑表结构。"}</p>
              {!!proposal.design.questions?.length && <><h4>待确认问题</h4><ul>{proposal.design.questions.map((question, index) => <li key={index}>{question}</li>)}</ul><p className="design-muted">可补充到上方需求后重新生成。</p></>}
              {!!proposal.design.assumptions.length && <><h4>设计假设</h4><ul>{proposal.design.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul></>}
              {!!proposal.design.tables.length && <ul className="design-proposal-tables">{proposal.design.tables.map((table, index) => <li key={index}>
                <details><summary><strong>{table.table}</strong> <span>{table.columns.length} 个字段 · {table.foreignKeys.length} 个外键</span></summary>
                  <ul>{table.columns.map(column => <li key={column.id}>{column.name} · {column.dataType}{column.primaryKey ? " · 主键" : ""}</li>)}</ul>
                </details>
              </li>)}</ul>}
              <div className="design-actions"><Button size="small" appearance="primary" disabled={busy || !candidate} onClick={imported ? () => { setPage("migration"); compareMigration("candidate"); } : adopt}>{imported ? "审阅候选差异" : design.tables.length ? "以候选替换草案" : "采用到草案"}</Button><Button size="small" disabled={busy} onClick={() => setProposal(null)}>丢弃候选</Button></div>
            </section>}
            {!proposal && (!!design.assumptions.length || !!design.questions?.length) && <details className="design-disclosure"><summary>方案假设与待确认问题</summary><ul>{[...design.assumptions, ...(design.questions ?? [])].map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
          </>}
          {page === "tables" && <>
            <div className="design-actions"><Button size="small" icon={<AddRegular />} disabled={busy} onClick={addTable}>添加表</Button>{selectedTable && <span title={tableReferenced ? "先移除其他表对本表的引用" : undefined}><Button size="small" icon={<DeleteRegular />} disabled={busy || tableReferenced} onClick={deleteTable}>删除当前表</Button></span>}</div>
            {selectedTable ? <DesignTableEditor plan={design} index={tableIndex} disabled={busy} onChange={modifyDesign} /> : <p className="design-muted">添加表或采用 AI 生成的方案。</p>}
          </>}
          {page === "relations" && <DesignRelationDiagram plan={design} />}
          {page === "migration" && imported && <DesignMigrationReview imported={imported} review={review} target={reviewTarget} busy={busy} hasCandidate={Boolean(candidate)}
            select={compareMigration} compare={() => compareMigration(reviewTarget, true)} adopt={adopt}
            copy={() => copySql(review?.sql)} exportSql={() => exportSql(review?.sql, true)} />}
          {page === "sql" && !imported && <>
            <div className="design-actions">
              <Button size="small" disabled={busy || !design.tables.length} onClick={previewSql}>重新预览</Button>
              <Button size="small" icon={<CopyRegular />} disabled={busy || !sql} onClick={() => copySql(sql?.sql)}>复制 SQL</Button>
              <Button size="small" icon={<DocumentArrowDownRegular />} disabled={busy || !sql} onClick={() => exportSql(sql?.sql)}>导出 SQL</Button>
              {sql && <span className="design-muted">{sql.statements} 条语句</span>}
            </div>
            {sql ? <pre className="design-sql" tabIndex={0} aria-label="待执行 SQL 预览">{sql.sql}</pre> : !busy && <p className="design-muted">{design.tables.length ? "校验通过后可查看和导出当前草案的 SQL。" : "添加表后可生成 SQL。"}</p>}
            <section className="design-trial" aria-label="试建与核对">
              <h3>试建与核对</h3>
              {design.engine === "mysql" ? <>
                <div className="design-actions"><Field label="MySQL 会话"><Select value={sessionId} disabled={busy} onChange={(_, data) => setSessionId(data.value)}>
                  <option value="">选择已连接的 MySQL 会话</option>{compatible.map(item => <option key={item.id} value={item.id} disabled={!statuses[item.id]?.connected}>{item.name}{statuses[item.id]?.connected ? "" : "（未连接）"}</option>)}
                </Select></Field><Button size="small" appearance="primary" disabled={busy || !sql || !target} onClick={() => { if (target && sql) setTrialReview({ session: target, design, sql: sql.sql }); }}>试建新库</Button></div>
                <p className="design-muted">试建需要有建库权限的已连接 MySQL 会话。创建的独立数据库可在对象浏览器中核对。</p>
              </> : <p className="design-muted">{designEngines[design.engine]} 支持设计、校验和导出 SQL。试建目前支持 MySQL。</p>}
              {trial && <div className="design-trial-result" role="status">
                <strong>试建成功 · {trial.value.database}</strong>
                <span>{trial.value.tables.length} 张表 · {trial.value.foreignKeyCount} 个外键已回读核对</span>
                {draftKey !== trial.design && <span className="design-muted">此结果对应先前试建的草案。</span>}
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
        <DialogTitle>在 MySQL 新库试建</DialogTitle>
        <DialogContent>{trialReview && <>
          <p>目标会话为 <strong>{trialReview.session.name}</strong>{trialReview.session.host && <>（{trialReview.session.host}:{trialReview.session.port ?? 3306}）</>} <EnvironmentBadge sessionId={trialReview.session.id} />。</p>
          <p>试建会在独立的新数据库中执行。系统在执行时将下方脚本中的库名替换为分配的新库名。</p>
          <pre className="design-sql" tabIndex={0} aria-label="试建 SQL 预览">{trialReview.sql}</pre>
        </>}</DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setTrialReview(null)}>取消</Button><Button appearance="primary" disabled={busy || !target || target.id !== trialReview?.session.id} onClick={startTrial}>确认试建</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </section>;
}
