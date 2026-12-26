import { tr } from "../../i18n";
import { TableBody, TableCell, TableHeader, TableRow } from '@fluentui/react-components';
import type { Engine, TableMeta } from '../../ipc/types';
import { fieldTypeStyle } from '../grid/valueColor';
import { splitColumnType } from './columnCapabilities';
import { ResizableSchemaTable, ResizableHeaderCell } from './ResizableSchemaTable';
import { SchemaListSurface } from './SchemaListSurface';
import { useColumnFocus, type ColumnFocusRequest } from './useColumnFocus';

export function ViewColumnsPanel({ detail, engine, active, columnFocus }: {
  detail: TableMeta; engine: Engine; active: boolean; columnFocus?: ColumnFocusRequest | null;
}) {
  const { rootRef, highlightedColumn } = useColumnFocus(columnFocus, active, detail.columns);
  const comments = detail.columns.some(column => Boolean(column.comment));
  return <SchemaListSurface ref={rootRef} className="dw-view-columns">
    <ResizableSchemaTable kind="structure" engine={engine} scopeId="view-columns" size="extra-small" aria-label={tr("视图列信息")} className="dw-schema-list">
      <TableHeader><TableRow>
        <ResizableHeaderCell>#</ResizableHeaderCell><ResizableHeaderCell>{tr("名称")}</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("类型")}</ResizableHeaderCell><ResizableHeaderCell>{tr("长度/集合")}</ResizableHeaderCell>
        <ResizableHeaderCell title={tr("服务器返回的结果列可空性")}>{tr("可空")}</ResizableHeaderCell>
        {comments && <ResizableHeaderCell>{tr("注释")}</ResizableHeaderCell>}
      </TableRow></TableHeader>
      <TableBody>{detail.columns.map(column => {
        const type = splitColumnType(column.rawType, engine), style = fieldTypeStyle(column.rawType, column.canonical);
        return <TableRow key={column.name} data-column-name={column.name} className={highlightedColumn === column.name ? 'dw-column-located' : undefined}>
          <TableCell>{column.ordinal}</TableCell><TableCell style={style} title={column.name}>{column.name}</TableCell>
          <TableCell style={style} title={column.rawType}>{type.type}{engine === 'mysql' && column.unsigned ? ' unsigned' : ''}</TableCell>
          <TableCell style={style}>{type.args || '—'}</TableCell><TableCell>{column.nullable ? tr("是") : tr("否")}</TableCell>
          {comments && <TableCell title={column.comment ?? undefined}>{column.comment || '—'}</TableCell>}
        </TableRow>;
      })}</TableBody>
    </ResizableSchemaTable>
  </SchemaListSurface>;
}
