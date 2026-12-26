import { tr } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Field, Input, Select, Tab, TabList } from "@fluentui/react-components";
import { AddRegular, DeleteRegular } from "@fluentui/react-icons";
import type { DraftColumn, DraftForeignKey, TableDraft } from "../../ipc/types";
import { newColumn } from "../table/createTableDraft";
import { DraftIndexes } from "../table/DraftRelations";
import { columnMeta, editColumn, replaceTable, type DesignPlan } from "./model";
import "./design-editor-navigation.css";

const types = {
  mysql: ["BIGINT", "INT", "VARCHAR(255)", "TEXT", "DECIMAL(12,2)", "DATETIME", "TIMESTAMP", "BOOLEAN", "JSON"],
  postgres: ["BIGINT", "INTEGER", "VARCHAR(255)", "TEXT", "NUMERIC(12,2)", "TIMESTAMPTZ", "BOOLEAN", "UUID", "JSONB"],
  sqlite: ["INTEGER", "TEXT", "REAL", "BLOB", "NUMERIC"],
};

interface EditorProps {
  plan: DesignPlan;
  index: number;
  disabled: boolean;
  onChange: (plan: DesignPlan) => void;
  focusTarget?: DesignEditorLocation | null;
}

export interface DesignEditorLocation {
  kind: "table" | "column" | "index" | "foreignKey";
  name?: string;
}

const sections = {
  table: "columns",
  column: "columns",
  index: "indexes",
  foreignKey: "relations",
} as const;

function locateEditorItem(root: HTMLDivElement, table: TableDraft, target: DesignEditorLocation) {
  if (target.kind === "table") return root.querySelector<HTMLElement>("[data-design-table-name] input:not(:disabled)");
  const items = { column: table.columns, index: table.indexes, foreignKey: table.foreignKeys }[target.kind];
  const position = items.findIndex(item => item.name === target.name);
  if (position < 0) return null;
  // 用序号找控件，字段和约束名称中可以包含 CSS 选择器特殊字符。
  const selector = target.kind === "index" ? tr("[aria-label=\"索引 {0} 名称\"]", position + 1) :
    `[data-design-editor-target="${target.kind}-${position}"]`;
  return root.querySelector<HTMLElement>(selector);
}

export function DesignTableEditor({ plan, index, disabled, onChange, focusTarget }: EditorProps) {
  const [section, setSection] = useState<"columns" | "indexes" | "relations">("columns");
  const editor = useRef<HTMLDivElement>(null);
  const handled = useRef<DesignEditorLocation | null>(null);
  const table = plan.tables[index];
  useEffect(() => {
    const root = editor.current;
    if (!root || !table || !focusTarget || handled.current === focusTarget) return;
    const next = sections[focusTarget.kind];
    if (section !== next) {
      setSection(next);
      return;
    }
    handled.current = focusTarget;
    // 对象已删时定位到对应分类，保留字段、索引和外键的编辑入口。
    const item = locateEditorItem(root, table, focusTarget) ?? root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    item?.scrollIntoView({ block: "nearest", inline: "nearest" });
    item?.focus({ preventScroll: true });
  }, [focusTarget, section, table]);
  if (!table) return null;
  const update = (patch: Partial<TableDraft>) => onChange(replaceTable(plan, index, { ...table, ...patch }));
  const changeColumn = (column: number, patch: Partial<DraftColumn>) => onChange(editColumn(plan, index, column, patch));
  const addColumn = () => {
    const names = new Set(table.columns.map(column => column.name.toLowerCase()));
    let count = table.columns.length + 1;
    while (names.has(`column_${count}`)) count++;
    update({ columns: [...table.columns, newColumn(plan.engine, `column_${count}`)] });
  };
  const canRemove = (name: string) => !table.indexes.some(item => item.columns.some(column => column.name === name)) &&
    !table.foreignKeys.some(key => key.columns.includes(name)) &&
    !plan.tables.some(item => item.foreignKeys.some(key => key.refTable === table.table && key.refColumns.includes(name)));

  return <div className="design-table-editor" ref={editor}>
    <div className="design-field-pair">
      <Field label={tr("表名")} required data-design-table-name><Input value={table.table} disabled={disabled} onChange={(_, data) => update({ table: data.value })} /></Field>
      {plan.engine !== "sqlite" && <Field label={tr("表注释")}><Input value={table.options.comment ?? ""} disabled={disabled} onChange={(_, data) => update({ options: { ...table.options, comment: data.value } })} /></Field>}
    </div>
    <TabList size="small" selectedValue={section} onTabSelect={(_, data) => setSection(data.value as typeof section)} aria-label={tr("表结构类别")}>
      <Tab value="columns">{tr("字段 · ")}{table.columns.length}</Tab>
      <Tab value="indexes">{tr("索引 · ")}{table.indexes.length}</Tab>
      <Tab value="relations">{tr("外键 · ")}{table.foreignKeys.length}</Tab>
    </TabList>
    {section === "columns" && <>
      <div className="design-actions"><Button size="small" icon={<AddRegular />} disabled={disabled} onClick={addColumn}>{tr("添加字段")}</Button></div>
      <datalist id="design-column-types">{types[plan.engine].map(type => <option key={type} value={type} />)}</datalist>
      <div className="design-column-scroll">
        <table className="design-columns" aria-label={tr("字段草案")}>
          <thead><tr><th>{tr("字段名")}</th><th>{tr("类型")}</th><th>{tr("主键")}</th><th>{tr("可空")}</th><th>{tr("自增")}</th><th>{tr("默认值")}</th>{plan.engine !== "sqlite" && <th>{tr("注释")}</th>}<th aria-label={tr("字段操作")} /></tr></thead>
          <tbody>{table.columns.map((column, i) => {
            const label = tr("字段 {0}", i + 1);
            const removable = canRemove(column.name);
            return <tr key={column.id} tabIndex={-1} data-design-editor-target={`column-${i}`}>
              <td><Input size="small" aria-label={tr("{0} 名称", label)} value={column.name} disabled={disabled} onChange={(_, data) => changeColumn(i, { name: data.value })} /></td>
              <td><Input size="small" aria-label={tr("{0} 类型", label)} list="design-column-types" value={column.dataType} disabled={disabled} onChange={(_, data) => changeColumn(i, { dataType: data.value })} /></td>
              <td><Checkbox aria-label={tr("{0} 主键", label)} checked={column.primaryKey} disabled={disabled} onChange={(_, data) => changeColumn(i, { primaryKey: data.checked === true })} /></td>
              <td><Checkbox aria-label={tr("{0} 可空", label)} checked={column.nullable} disabled={disabled || column.primaryKey || column.autoIncrement} onChange={(_, data) => changeColumn(i, { nullable: data.checked === true })} /></td>
              <td><Checkbox aria-label={tr("{0} 自增", label)} checked={column.autoIncrement} disabled={disabled} onChange={(_, data) => changeColumn(i, { autoIncrement: data.checked === true })} /></td>
              <td><div className="design-default-value">
                <Select size="small" aria-label={tr("{0} 默认值类型", label)} value={column.defaultMode || "none"} disabled={disabled || column.autoIncrement} onChange={(_, data) => changeColumn(i, { defaultMode: data.value, defaultValue: "" })}>
                  <option value="none">{tr("无")}</option>{column.nullable && <option value="null">NULL</option>}<option value="literal">{tr("常量")}</option><option value="timestamp">{tr("当前时间")}</option>
                </Select>
                {column.defaultMode === "literal" && <Input size="small" aria-label={tr("{0} 默认值", label)} value={column.defaultValue} disabled={disabled} onChange={(_, data) => changeColumn(i, { defaultValue: data.value })} />}
              </div></td>
              {plan.engine !== "sqlite" && <td><Input size="small" aria-label={tr("{0} 注释", label)} value={column.comment} disabled={disabled} onChange={(_, data) => changeColumn(i, { comment: data.value })} /></td>}
              <td><span title={removable ? undefined : tr("先移除索引和外键中的引用")}><Button appearance="subtle" size="small" icon={<DeleteRegular />} aria-label={tr("删除{0}", label)} disabled={disabled || !removable} onClick={() => update({ columns: table.columns.filter((_, position) => position !== i) })} /></span></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {!table.columns.length && <p className="design-muted">{tr("添加一个字段以开始定义表结构。")}</p>}
    </>}
    {section === "indexes" && <DraftIndexes value={table.indexes} columns={table.columns.map(columnMeta)} engine={plan.engine} disabled={disabled} onChange={indexes => update({ indexes })} />}
    {section === "relations" && <ForeignKeys table={table} plan={plan} tableIndex={index} disabled={disabled} onChange={foreignKeys => update({ foreignKeys })} />}
  </div>;
}

function ForeignKeys({ table, plan, tableIndex, disabled, onChange }: {
  table: TableDraft; plan: DesignPlan; tableIndex: number; disabled: boolean; onChange: (value: DraftForeignKey[]) => void;
}) {
  const rules = ["NO ACTION", "RESTRICT", "CASCADE", "SET NULL", ...(plan.engine === "mysql" ? [] : ["SET DEFAULT"])];
  const addKey = () => {
    const names = new Set(plan.tables.flatMap(item => item.foreignKeys.map(key => key.name.toLowerCase())));
    let index = table.foreignKeys.length + 1;
    while (names.has(`fk_design_${tableIndex + 1}_${index}`)) index++;
    onChange([...table.foreignKeys, {
      name: `fk_design_${tableIndex + 1}_${index}`, refTable: "", refSchema: null,
      columns: [""], refColumns: [""], onDelete: "NO ACTION", onUpdate: "NO ACTION",
    }]);
  };
  const replace = (index: number, change: Partial<DraftForeignKey>) => onChange(table.foreignKeys.map((key, position) => position === index ? { ...key, ...change } : key));
  const replaceColumn = (values: string[], length: number, index: number, value: string) => Array.from({ length }, (_, position) => position === index ? value : values[position] ?? "");

  return <>
    <div className="design-actions"><Button size="small" icon={<AddRegular />} disabled={disabled} onClick={addKey}>{tr("添加外键")}</Button></div>
    {!table.foreignKeys.length && <p className="design-muted">{tr("可将本表字段关联到方案中的另一张表。")}</p>}
    {table.foreignKeys.map((key, index) => {
      const target = plan.tables.find(item => item.table === key.refTable);
      const length = Math.max(1, key.columns.length, key.refColumns.length);
      return <section className="design-relation-edit" aria-label={tr("外键 {0}", index + 1)} key={index} tabIndex={-1} data-design-editor-target={`foreignKey-${index}`}>
        <div className="design-actions">
          <Field label={tr("外键名")}><Input size="small" value={key.name} disabled={disabled} onChange={(_, data) => replace(index, { name: data.value })} /></Field>
          <Field label={tr("引用表")}><Select size="small" value={key.refTable} disabled={disabled} onChange={(_, data) => replace(index, { refTable: data.value, refSchema: null, refColumns: Array.from({ length }, () => "") })}>
            <option value="">{tr("选择方案中的表")}</option>{plan.tables.map((item, i) => item.table && <option key={i} value={item.table}>{item.table}</option>)}
          </Select></Field>
          <Field label={tr("删除规则")}><Select size="small" value={key.onDelete} disabled={disabled} onChange={(_, data) => replace(index, { onDelete: data.value })}>{rules.map(rule => <option key={rule}>{rule}</option>)}</Select></Field>
          <Field label={tr("更新规则")}><Select size="small" value={key.onUpdate} disabled={disabled} onChange={(_, data) => replace(index, { onUpdate: data.value })}>{rules.map(rule => <option key={rule}>{rule}</option>)}</Select></Field>
          <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label={tr("删除外键 {0}", index + 1)} disabled={disabled} onClick={() => onChange(table.foreignKeys.filter((_, position) => position !== index))} />
        </div>
        {Array.from({ length }, (_, position) => <div key={position} className="design-actions">
          <Select size="small" aria-label={tr("来源字段 {0}", position + 1)} disabled={disabled} value={key.columns[position] ?? ""} onChange={(_, data) => replace(index, { columns: replaceColumn(key.columns, length, position, data.value) })}>
            <option value="">{tr("选择本表字段")}</option>{table.columns.map(item => item.name && <option key={item.id} value={item.name}>{item.name}</option>)}
          </Select>
          <span aria-hidden="true">→</span>
          <Select size="small" aria-label={tr("引用字段 {0}", position + 1)} disabled={disabled || !target} value={key.refColumns[position] ?? ""} onChange={(_, data) => replace(index, { refColumns: replaceColumn(key.refColumns, length, position, data.value) })}>
            <option value="">{tr("选择引用字段")}</option>{target?.columns.map(item => item.name && <option key={item.id} value={item.name}>{item.name}</option>)}
          </Select>
          {length > 1 && <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label={tr("移除字段配对 {0}", position + 1)} disabled={disabled} onClick={() => replace(index, { columns: key.columns.filter((_, i) => position !== i), refColumns: key.refColumns.filter((_, i) => position !== i) })} />}
        </div>)}
        <Button size="small" appearance="subtle" icon={<AddRegular />} disabled={disabled} onClick={() => replace(index, { columns: [...replaceColumn(key.columns, length, -1, ""), ""], refColumns: [...replaceColumn(key.refColumns, length, -1, ""), ""] })}>{tr("添加字段配对")}</Button>
      </section>;
    })}
  </>;
}
