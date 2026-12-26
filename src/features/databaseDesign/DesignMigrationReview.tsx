import { tr } from "../../i18n";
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
    <summary>{tr("AI 假设与待确认问题（{0}）", assumptions.length + questions.length)}</summary>
    {assumptions.length > 0 && <>
      <h3>{tr("设计假设")}</h3>
      <ul>{assumptions.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </>}
    {questions.length > 0 && <>
      <h3>{tr("待确认问题")}</h3>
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
  return <section className="design-migration" aria-label={tr("迁移差异审阅")}>
    <div className="design-actions">
      <Button size="small" aria-pressed={candidate} appearance={candidate ? "primary" : "secondary"} disabled={busy || !proposal} onClick={() => select("candidate")}>{tr("本次 AI 改动")}</Button>
      <Button size="small" aria-pressed={!candidate} appearance={candidate ? "secondary" : "primary"} disabled={busy} onClick={() => select("draft")}>{tr("最终迁移")}</Button>
      <Button size="small" disabled={busy} onClick={compare}>{tr("重新比较")}</Button>
      <div className="design-spacer" />
      {candidate ? <Button size="small" appearance="primary" disabled={busy || !review || !selected.size} onClick={adopt}>{tr("采用所选改动")}</Button> : <>
        {undoLabel && <Button size="small" icon={<ArrowUndoRegular />} disabled={busy} onClick={undo}>{undoLabel}</Button>}
        <Button size="small" icon={<CopyRegular />} disabled={busy || !sql} onClick={copy}>{tr("复制迁移 SQL")}</Button>
        <Button size="small" icon={<DocumentArrowDownRegular />} disabled={busy || !sql} onClick={exportSql}>{tr("导出迁移 SQL")}</Button>
      </>}
    </div>
    <div className="design-actions">
      <strong>{candidate ? tr("当前草案 → AI 候选") : tr("原始结构快照 → 当前草案")}</strong>
      <span className="design-muted">{imported.design.database}{tr(" · 原始快照 ")}{tr("{0} 张表", imported.design.tables.length)}</span>
    </div>
    {candidate && proposal && <CandidateNotes proposal={proposal} />}
    {!candidate && imported.warnings.length > 0 && <details className="design-disclosure">
      <summary>{tr("导入提示（{0}）", imported.warnings.length)}</summary>
      <ul>{imported.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
    </details>}
    {review && <>
      <div className="design-actions">
        <p role="status">{changes.length ? tr("{0} 项差异{1}{2}", changes.length, manual ? tr(" · {0} 项需手工审阅", manual) : "", candidate ? tr(" · 已选 {0} 项", selected.size) : "") : tr("未检测到结构差异。")}</p>
        {changes.length > 0 && <Select size="small" aria-label={tr("筛选差异")} value={filter} onChange={(_, data) => setFilter(data.value as ChangeFilter)}>
          <option value="all">{tr("全部差异")}</option>
          <option value="ready">{candidate ? tr("可采用") : tr("可生成 SQL")}</option>
          <option value="manual">{tr("需手工审阅")}</option>
        </Select>}
      </div>
      {candidate && changes.length > manual && <p className="design-muted">{tr("勾选时会连同所需改动一起选中，未勾选的改动将跳过。")}</p>}
      {changes.length > 0 && visibleGroups.size === 0 && <p className="design-muted">{tr("当前筛选没有匹配的差异。")}</p>}
      {visibleGroups.size > 0 && <div className="design-change-groups" aria-label={tr("结构差异")}>
        {[...visibleGroups].map(([table, group]) => <section className="design-change-group" aria-label={table} key={table}>
          <h3>{table} <span className="design-muted">· {tr("{0} 项变更", group.length)}</span></h3>
          <ul className="design-change-list">
            {group.map(change => {
              const id = "id" in change ? change.id : JSON.stringify([change.kind, change.table, change.object]);
              const dependencies = "dependsOn" in change ? change.dependsOn.map(dependency => candidateItems.get(dependency)).filter((item): item is CandidateChange => Boolean(item)) : [];
              const title = changeLabel(change);
              return <li key={id}>
                <div className="design-actions">
                  {candidate && change.status === "ready" && <Checkbox aria-label={tr("选择 {0}", title)} checked={selected.has(id)} disabled={busy} onChange={(_, data) => toggle(id, data.checked === true)} />}
                  <strong>{title}</strong>
                  <span className={change.status === "manual" ? "design-change-manual" : "design-muted"}>{change.status === "manual" ? tr("需手工审阅") : candidate ? tr("可采用") : tr("可生成 SQL")}</span>
                  <div className="design-spacer" />
                  {canLocate(change) && <Button size="small" appearance="subtle" icon={<TargetRegular />} disabled={busy} onClick={() => locate(change)}>{tr("定位到结构")}</Button>}
                  {!candidate && canRestore(change) && <Button size="small" appearance="subtle" disabled={busy} onClick={() => restore(change)}>{tr("恢复原定义")}</Button>}
                </div>
                <p>{change.description}</p>
                {dependencies.length > 0 && <p className="design-muted">{tr("依赖 ")}{dependencies.map(changeLabel).join(tr("、"))}</p>}
                {(change.before !== null || change.after !== null) && <dl className="design-change-values">
                  {change.before !== null && <div><dt>{candidate ? tr("当前草案") : tr("原结构")}</dt><dd>{change.before}</dd></div>}
                  {change.after !== null && <div><dt>{candidate ? tr("AI 建议") : tr("修改后")}</dt><dd>{change.after}</dd></div>}
                </dl>}
              </li>;
            })}
          </ul>
        </section>)}
      </div>}
      {!candidate && manual > 0 && <p className="design-muted">{tr("请先处理需手工审阅的变更，再导出完整的迁移 SQL。")}</p>}
      {sql && <>
        <div className="design-actions"><h3>{tr("迁移 SQL")}</h3><span className="design-muted">{finalReview?.statements}{tr(" 条语句")}</span></div>
        <pre className="design-sql" tabIndex={0} aria-label={tr("迁移 SQL 预览")}>{sql}</pre>
      </>}
    </>}
  </section>;
}
