import { tr } from "../../i18n";
import { useId } from "react";
import { autoLayout, bounds, CARD_WIDTH, cardHeight, displayedColumns, emptyLayout, relationPath, relations, ROW_HEIGHT, tableKey, type ErTable } from "../er/model";
import { columnMeta, type DesignPlan } from "./model";
import "./design-editor-navigation.css";

const cardHeaderHeight = 38;

export function DesignRelationDiagram({ plan, onOpenTable }: { plan: DesignPlan; onOpenTable?: (index: number) => void }) {
  const marker = `design-relation-arrow-${useId()}`;
  const tables: (ErTable & { draftIndex: number })[] = plan.tables.map((table, index) => ({
    key: tableKey(plan.database, null, table.table || `__unnamed_${index}`),
    database: plan.database, name: table.table || tr("未命名表 {0}", index + 1), draftIndex: index,
    meta: {
      kind: "table", name: table.table, columns: table.columns.map(columnMeta),
      primaryKey: table.columns.filter(column => column.primaryKey).map(column => column.name),
      indexes: [], foreignKeys: table.foreignKeys, comment: table.options.comment,
    },
  }));
  const unique = [...new Map(tables.map(table => [table.key, table])).values()];
  const edges = relations(unique, []);
  const base = { ...emptyLayout(), comments: false };
  const layout = { ...base, positions: autoLayout(unique, edges, base) };
  const { width, height } = bounds(unique, edges, layout);

  if (!tables.length) return <p className="design-muted">{tr("添加表后可查看 ER 图。")}</p>;
  return <section aria-label={tr("设计稿关系图")} className="design-relations">
    <div className="design-diagram-scroll" tabIndex={0} aria-label={tr("滚动查看关系图")}>
      <div className="design-diagram-canvas">
        <svg className="design-diagram" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-labelledby={marker + "-title"} role="img">
          <title id={marker + "-title"}>{tr("设计稿 ER 图")}</title>
          <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--colorBrandForeground1)" /></marker></defs>
          {edges.map(edge => <path key={edge.id} d={relationPath(edge, unique, edges, layout)} fill="none" stroke="var(--colorBrandForeground1)" strokeWidth="1.5" markerEnd={`url(#${marker})`}><title>{edge.name}</title></path>)}
          {unique.map(table => {
            const point = layout.positions[table.key];
            const columns = displayedColumns(table, edges, layout);
            return <g key={table.key} transform={`translate(${point.x},${point.y})`}
              className={onOpenTable ? "design-diagram-table-card" : undefined}
              onClick={onOpenTable ? () => onOpenTable(table.draftIndex) : undefined}>
              <title>{table.name}</title>
              <rect width={CARD_WIDTH} height={cardHeight(table, edges, layout)} rx="7" className="design-diagram-card" />
              <line x1="0" x2={CARD_WIDTH} y1={cardHeaderHeight} y2={cardHeaderHeight} className="design-diagram-divider" />
              <svg x="12" y="0" width={CARD_WIDTH - 24} height={cardHeaderHeight} overflow="hidden"><text y="24" className="design-diagram-title">{table.name}</text></svg>
              {columns.map((column, index) => <g key={column.ordinal} transform={`translate(0,${42 + index * ROW_HEIGHT})`}>
                <title>{column.name} · {column.rawType}</title>
                <text x="12" y="17" className="design-diagram-key">{table.meta?.primaryKey.includes(column.name) ? "PK" : edges.some(edge => edge.from === table.key && edge.columns.includes(column.name)) ? "FK" : ""}</text>
                <svg x="39" width="151" height={ROW_HEIGHT} overflow="hidden"><text y="17">{column.name}</text></svg>
                <svg x="189" width="91" height={ROW_HEIGHT} overflow="hidden"><text y="17" className="design-diagram-type">{column.rawType}</text></svg>
              </g>)}
              <text x="12" y={59 + columns.length * ROW_HEIGHT} className="design-diagram-type">{tr("{0} 个字段", table.meta?.columns.length ?? 0)}</text>
            </g>;
          })}
        </svg>
        {onOpenTable && unique.map(table => {
          const point = layout.positions[table.key];
          const label = tr("打开表结构 {0}", table.name);
          return <button type="button" key={table.key} className="design-diagram-table-button" aria-label={label} title={label}
            style={{ left: point.x, top: point.y, width: CARD_WIDTH, height: cardHeaderHeight }}
            onClick={() => onOpenTable(table.draftIndex)} />;
        })}
      </div>
    </div>
    {edges.length > 0 && <ul className="design-relation-list" aria-label={tr("外键映射")}>
      {plan.tables.flatMap((table, index) => table.foreignKeys.map((key, relation) => <li key={`${index}:${relation}`}>
        <strong>{key.name || tr("未命名外键")}</strong>{table.table} ({key.columns.join(", ")}) → {key.refTable} ({key.refColumns.join(", ")})
      </li>))}
    </ul>}
  </section>;
}
