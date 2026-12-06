import { Button } from "@fluentui/react-components";
import { CopyRegular, DocumentArrowDownRegular } from "@fluentui/react-icons";
import type { ImportBaseline, MigrationPreview } from "./model";

export type MigrationTarget = "draft" | "candidate";

export function DesignMigrationReview({ imported, review, target, busy, hasCandidate, select, compare, adopt, copy, exportSql }: {
  imported: ImportBaseline;
  review: MigrationPreview | null;
  target: MigrationTarget;
  busy: boolean;
  hasCandidate: boolean;
  select: (target: MigrationTarget) => void;
  compare: () => void;
  adopt: () => void;
  copy: () => void;
  exportSql: () => void;
}) {
  const candidate = target === "candidate";
  const sql = candidate ? null : review?.sql;
  const manual = review?.changes.filter(change => change.status === "manual").length ?? 0;

  return <section className="design-migration" aria-label="迁移差异审阅">
    <div className="design-actions">
      <strong>原始结构快照</strong>
      <span className="design-muted">{imported.design.database} · {imported.design.tables.length} 张表</span>
    </div>
    <div className="design-actions">
      <Button size="small" aria-pressed={!candidate} appearance={candidate ? "secondary" : "primary"} disabled={busy} onClick={() => select("draft")}>当前草案</Button>
      {hasCandidate && <Button size="small" aria-pressed={candidate} appearance={candidate ? "primary" : "secondary"} disabled={busy} onClick={() => select("candidate")}>AI 修改候选</Button>}
      <Button size="small" disabled={busy} onClick={compare}>重新比较</Button>
      <div className="design-spacer" />
      {candidate ? <Button size="small" appearance="primary" disabled={busy || !review} onClick={adopt}>采用修改候选</Button> : <>
        <Button size="small" icon={<CopyRegular />} disabled={busy || !sql} onClick={copy}>复制迁移 SQL</Button>
        <Button size="small" icon={<DocumentArrowDownRegular />} disabled={busy || !sql} onClick={exportSql}>导出迁移 SQL</Button>
      </>}
    </div>
    {!!imported.warnings.length && <details className="design-disclosure">
      <summary>导入提示（{imported.warnings.length}）</summary>
      <ul>{imported.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
    </details>}
    {review && <>
      <p role="status">{review.changes.length ? `${review.changes.length} 项差异${manual ? ` · ${manual} 项需手工审阅` : ""}` : "未检测到结构差异。"}</p>
      {!!review.changes.length && <ul className="design-change-list" aria-label="结构差异">
        {review.changes.map((change, index) => <li key={index}>
          <div className="design-actions">
            <strong>{change.table}{change.object ? ` / ${change.object}` : ""}</strong>
            <span className={change.status === "manual" ? "design-change-manual" : "design-muted"}>{change.status === "manual" ? "需手工审阅" : "可生成 SQL"}</span>
          </div>
          <p>{change.description}</p>
          {(change.before !== null || change.after !== null) && <dl className="design-change-values">
            {change.before !== null && <div><dt>原结构</dt><dd>{change.before}</dd></div>}
            {change.after !== null && <div><dt>修改后</dt><dd>{change.after}</dd></div>}
          </dl>}
        </li>)}
      </ul>}
      {manual > 0 && <p className="design-muted">请先处理需手工审阅的变更，再导出完整的迁移 SQL。</p>}
      {candidate && review.sql && <p className="design-muted">采用候选后可复制或导出迁移 SQL。</p>}
      {sql && <>
        <div className="design-actions"><h3>迁移 SQL</h3><span className="design-muted">{review.statements} 条语句</span></div>
        <pre className="design-sql" tabIndex={0} aria-label="迁移 SQL 预览">{sql}</pre>
      </>}
    </>}
  </section>;
}
