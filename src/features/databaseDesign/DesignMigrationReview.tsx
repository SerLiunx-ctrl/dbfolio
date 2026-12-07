import { useEffect, useState } from "react";
import { Button, Checkbox, Select } from "@fluentui/react-components";
import { ArrowUndoRegular, CopyRegular, DocumentArrowDownRegular, TargetRegular } from "@fluentui/react-icons";
import type { CandidateChange, CandidateReview, DesignPlan, ImportBaseline, MigrationChange, MigrationPreview } from "./model";

export type MigrationTarget = "draft" | "candidate";
type ChangeFilter = "all" | "ready" | "manual";

interface ReviewProps {
  imported: ImportBaseline;
  finalReview: MigrationPreview | null;
  candidateReview: CandidateReview | null;
  proposal: DesignPlan | null;
  target: MigrationTarget;
  busy: boolean;
  selected: ReadonlySet<string>;
  undoLabel?: string;
  select: (target: MigrationTarget) => void;
  compare: () => void;
  toggle: (id: string, checked: boolean) => void;
  adopt: () => void;
  canLocate: (change: MigrationChange) => boolean;
  locate: (change: MigrationChange) => void;
  canRestore: (change: MigrationChange) => boolean;
  restore: (change: MigrationChange) => void;
  undo: () => void;
  copy: () => void;
  exportSql: () => void;
}

function changeLabel(change: MigrationChange) {
  return change.object ? `${change.table} / ${change.object}` : change.table;
}

function CandidateNotes({ proposal }: { proposal: DesignPlan }) {
  const { assumptions, questions = [] } = proposal;
  if (!assumptions.length && !questions.length) return null;
  return <details className="design-disclosure">
    <summary>AI 假设与待确认问题（{assumptions.length + questions.length}）</summary>
    {assumptions.length > 0 && <>
      <h3>设计假设</h3>
      <ul>{assumptions.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </>}
    {questions.length > 0 && <>
      <h3>待确认问题</h3>
      <ul>{questions.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </>}
  </details>;
}

export function DesignMigrationReview({
  imported, finalReview, candidateReview, proposal, target, busy, selected, undoLabel, select, compare,
  toggle, adopt, canLocate, locate, canRestore, restore, undo, copy, exportSql,
}: ReviewProps) {
  const [filter, setFilter] = useState<ChangeFilter>("all");
  useEffect(() => setFilter("all"), [target]);
  const candidate = target === "candidate";
  const review = candidate ? candidateReview : finalReview;
  const sql = candidate ? null : finalReview?.sql;
  const changes = review?.changes ?? [];
  const manual = changes.filter(change => change.status === "manual").length;
  const candidateItems = new Map((candidateReview?.changes ?? []).map(change => [change.id, change]));
  const visibleGroups = new Map<string, Array<MigrationChange | CandidateChange>>();
  for (const change of changes) {
    if (filter !== "all" && change.status !== filter) continue;
    const group = visibleGroups.get(change.table) ?? [];
    group.push(change);
    visibleGroups.set(change.table, group);
  }
  return <section className="design-migration" aria-label="迁移差异审阅">
    <div className="design-actions">
      <Button size="small" aria-pressed={candidate} appearance={candidate ? "primary" : "secondary"} disabled={busy || !proposal} onClick={() => select("candidate")}>本次 AI 改动</Button>
      <Button size="small" aria-pressed={!candidate} appearance={candidate ? "secondary" : "primary"} disabled={busy} onClick={() => select("draft")}>最终迁移</Button>
      <Button size="small" disabled={busy} onClick={compare}>重新比较</Button>
      <div className="design-spacer" />
      {candidate ? <Button size="small" appearance="primary" disabled={busy || !review || !selected.size} onClick={adopt}>采用所选改动</Button> : <>
        {undoLabel && <Button size="small" icon={<ArrowUndoRegular />} disabled={busy} onClick={undo}>{undoLabel}</Button>}
        <Button size="small" icon={<CopyRegular />} disabled={busy || !sql} onClick={copy}>复制迁移 SQL</Button>
        <Button size="small" icon={<DocumentArrowDownRegular />} disabled={busy || !sql} onClick={exportSql}>导出迁移 SQL</Button>
      </>}
    </div>
    <div className="design-actions">
      <strong>{candidate ? "当前草案 → AI 候选" : "原始结构快照 → 当前草案"}</strong>
      <span className="design-muted">{imported.design.database} · 原始快照 {imported.design.tables.length} 张表</span>
    </div>
    {candidate && proposal && <CandidateNotes proposal={proposal} />}
    {!candidate && imported.warnings.length > 0 && <details className="design-disclosure">
      <summary>导入提示（{imported.warnings.length}）</summary>
      <ul>{imported.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
    </details>}
    {review && <>
      <div className="design-actions">
        <p role="status">{changes.length ? `${changes.length} 项差异${manual ? ` · ${manual} 项需手工审阅` : ""}${candidate ? ` · 已选 ${selected.size} 项` : ""}` : "未检测到结构差异。"}</p>
        {changes.length > 0 && <Select size="small" aria-label="筛选差异" value={filter} onChange={(_, data) => setFilter(data.value as ChangeFilter)}>
          <option value="all">全部差异</option>
          <option value="ready">{candidate ? "可采用" : "可生成 SQL"}</option>
          <option value="manual">需手工审阅</option>
        </Select>}
      </div>
      {candidate && changes.length > manual && <p className="design-muted">勾选时会连同所需改动一起选中，未勾选的改动将跳过。</p>}
      {changes.length > 0 && visibleGroups.size === 0 && <p className="design-muted">当前筛选没有匹配的差异。</p>}
      {visibleGroups.size > 0 && <div className="design-change-groups" aria-label="结构差异">
        {[...visibleGroups].map(([table, group]) => <section className="design-change-group" aria-label={table} key={table}>
          <h3>{table} <span className="design-muted">· {group.length} 项</span></h3>
          <ul className="design-change-list">
            {group.map(change => {
              const id = "id" in change ? change.id : JSON.stringify([change.kind, change.table, change.object]);
              const dependencies = "dependsOn" in change ? change.dependsOn.map(dependency => candidateItems.get(dependency)).filter((item): item is CandidateChange => Boolean(item)) : [];
              const title = changeLabel(change);
              return <li key={id}>
                <div className="design-actions">
                  {candidate && change.status === "ready" && <Checkbox aria-label={`选择 ${title}`} checked={selected.has(id)} disabled={busy} onChange={(_, data) => toggle(id, data.checked === true)} />}
                  <strong>{title}</strong>
                  <span className={change.status === "manual" ? "design-change-manual" : "design-muted"}>{change.status === "manual" ? "需手工审阅" : candidate ? "可采用" : "可生成 SQL"}</span>
                  <div className="design-spacer" />
                  {canLocate(change) && <Button size="small" appearance="subtle" icon={<TargetRegular />} disabled={busy} onClick={() => locate(change)}>定位到结构</Button>}
                  {!candidate && canRestore(change) && <Button size="small" appearance="subtle" disabled={busy} onClick={() => restore(change)}>恢复原定义</Button>}
                </div>
                <p>{change.description}</p>
                {dependencies.length > 0 && <p className="design-muted">依赖 {dependencies.map(changeLabel).join("、")}</p>}
                {(change.before !== null || change.after !== null) && <dl className="design-change-values">
                  {change.before !== null && <div><dt>{candidate ? "当前草案" : "原结构"}</dt><dd>{change.before}</dd></div>}
                  {change.after !== null && <div><dt>{candidate ? "AI 建议" : "修改后"}</dt><dd>{change.after}</dd></div>}
                </dl>}
              </li>;
            })}
          </ul>
        </section>)}
      </div>}
      {!candidate && manual > 0 && <p className="design-muted">请先处理需手工审阅的变更，再导出完整的迁移 SQL。</p>}
      {sql && <>
        <div className="design-actions"><h3>迁移 SQL</h3><span className="design-muted">{finalReview?.statements} 条语句</span></div>
        <pre className="design-sql" tabIndex={0} aria-label="迁移 SQL 预览">{sql}</pre>
      </>}
    </>}
  </section>;
}
