import { tr } from "../../i18n";
import {ViewColumnsPanel} from './ViewColumnsPanel';
import { TableListToolbar } from "./TableListToolbar";
import { SchemaListSurface } from "./SchemaListSurface";
import {ResizableSchemaTable as Table,ResizableHeaderCell as TableHeaderCell} from './ResizableSchemaTable';
import Editor from "@monaco-editor/react";
import { useEditorTheme } from "../../useEditorTheme";
import { MetadataTag, TypedColumns, useReferenceColumns } from "./MetadataText";
import { useColumnFocus, type ColumnFocusRequest } from "./useColumnFocus";
import { columnCapabilities } from "./columnCapabilities";
import {InlineColumnRow,type ColumnEdit} from "./InlineColumnRow";
import {useColumnTypeCatalog} from './useColumnTypeCatalog';
import {usePendingEdit} from "../../stores/useEditGuard";
import {InfoHint} from '../../common/InfoHint';
import { newColumn, updateColumnDraft } from "./createTableDraft";

import {
  Button,
  Select,
  Menu, MenuTrigger, MenuPopover,
  MenuDivider,
  MenuItem,
  MenuList,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
  makeStyles,
  mergeClasses,
  tokens,
} from "@fluentui/react-components";
import {
  AddRegular,
  ArrowClockwiseRegular,
  ArrowDownRegular,
  ArrowUpRegular,
  CheckmarkRegular,
  CodeRegular,
  CopyRegular,
  DeleteRegular,
  DismissRegular,
  EditRegular,
  InfoRegular,
  LinkRegular,
} from "@fluentui/react-icons";
import { useState } from "react";
import { ActionContextMenu } from "../../app/ActionContextMenu";
import { ContextMenuPortal, ContextMenuSurface } from "../../app/ContextMenuPortal";
import { useNotify } from "../../app/toast";
import { api } from "../../ipc";
import type {
  DdlSpec,
  ColumnMeta,
  ColumnPosition,
  DraftColumn,
  Engine,
  ForeignKeyMeta,
  IndexMeta,
  TableMeta,
} from "../../ipc/types";
import { useTabStore, type TableTab } from "../../stores/useTabStore";
import { ConfirmSqlDialog } from "./ConfirmSqlDialog";
import { ForeignKeyDialog } from "./ForeignKeyDialog";
import { IndexDialog } from "./IndexDialog";
import { ddlContent } from "./ddlContent";
import { ensureSqlLanguage, sqlLanguage } from "../../sqlLanguage";

const useStyles = makeStyles({
  wrap: {
    flex: 1,
    width: "100%",
    minWidth: 0,
    boxSizing: "border-box",
    minHeight: 0,
    overflow: "auto",
    padding: "10px 16px 28px",
  },
  toolbar: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    marginBottom: "10px",
  },
  schemaPanel: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    width: "100%",
    minWidth: 0,
    minHeight: 0,
    boxSizing: "border-box",
    overflow: "hidden",
  },
  spacer: { flex: 1 },
  sectionTitle: {
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    marginBottom: "8px",
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  mono: {
    fontFamily: '"Cascadia Mono", Consolas, monospace',
    fontSize: "12px",
    fontWeight: 400,
  },
  muted: { color: tokens.colorNeutralForeground3 },
  empty: {
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    padding: "16px 0",
  },
  addRow: {
    backgroundColor: tokens.colorNeutralBackground3,
  },
  addCell: {
    display: "flex",
    alignItems: "center",
    gap: "4px",
  },
  addHint: {
    fontSize: "10px",
    color: tokens.colorNeutralForeground3,
    whiteSpace: "nowrap",
  },
  menuOverlay: {
    position: "fixed",
    inset: 0,
    zIndex: 1198,
  },
  menu: {
    position: "fixed",
    zIndex: 1199,
    minWidth: "180px",
    padding: "4px",
    borderRadius: "6px",
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    boxShadow: tokens.shadow16,
  },
});


interface PanelProps {
  tab: TableTab;
  detail: TableMeta;
  engine: Engine;
  readOnly: boolean;
  onChanged: () => void;
  onDropped?: () => void;
  columnFocus?: ColumnFocusRequest | null;
  active?: boolean;
  onColumnClick?: (name: string) => void;
}

interface AddDraft {
  position: ColumnPosition;
  column: DraftColumn;
  key: 'none'|'primary'|'index'|'unique';
}

export function ColumnsPanel(props: PanelProps) {
  return props.detail.kind === 'view' ? <ViewColumnsPanel detail={props.detail} engine={props.engine} columnFocus={props.columnFocus} active={props.active??true}/> : <TableColumnsPanel {...props}/>;
}
function TableColumnsPanel({
  tab,
  detail,
  engine,
  readOnly,
  onChanged,
  onDropped,
  columnFocus,
  active = true,
}: PanelProps) {
  const styles = useStyles();
  const { rootRef, highlightedColumn } = useColumnFocus(columnFocus, active, detail.columns);
  const notify = useNotify();
  const [dropColumn, setDropColumn] = useState<ColumnMeta | null>(null);
  const [dropTable, setDropTable] = useState(false);
  const [draft, setDraft] = useState<AddDraft | null>(null);
  const [rowMenu, setRowMenu] = useState<{
    x: number;
    y: number;
    column: ColumnMeta;
  } | null>(null);

  const canEdit = !readOnly && detail.kind === "table";
  const [flags,setFlags]=useState<Record<string,ColumnEdit>>({});
  const [flagsOpen,setFlagsOpen]=useState(false),[flagsBusy,setFlagsBusy]=useState(false);
  const dirtyFlags=Object.keys(flags).length>0;
  const caps = columnCapabilities(engine);
  const typeCatalog=useColumnTypeCatalog(tab.sessionId,tab.database,engine,detail);
  const flagSpec:DdlSpec={type:'columnFlags',schema:tab.schema,table:tab.table,changes:Object.entries(flags).map(([name,v])=>({name,...v,newName:v.newName?.trim()}))};
  const saveFlags=async()=>{if(readOnly)throw Error(tr("当前会话为只读模式"));setFlagsBusy(true);try{await api.ddlApply(tab.sessionId,tab.database,flagSpec,true);setFlags({});onChanged();}finally{setFlagsBusy(false);}};
  usePendingEdit({tabId:tab.id,sessionId:tab.sessionId,label:tr("列属性"),save:saveFlags,discard:()=>setFlags({}),preview:()=>api.ddlPreview(tab.sessionId,tab.database,flagSpec),busy:()=>flagsBusy},dirtyFlags,tab.id+':column-flags');

  const [columnIndex,setColumnIndex]=useState<{initial?:IndexMeta;selectedColumns:string[]}|null>(null);
  const supportsMove = caps.reorder;


  const addIndex = draft
    ? draft.position.first
      ? 0
      : draft.position.after
        ? detail.columns.findIndex((column) => column.name === draft.position.after) + 1
        : detail.columns.length
    : -1;

  const startAdd = (position: ColumnPosition) => setDraft({position,column:newColumn(engine),key:'none'});
  const addSpec=():DdlSpec=>{
    if(!draft)throw Error(tr("没有待添加的列"));
    if(!draft.column.name.trim())throw Error(tr("字段名不能为空"));
    return {type:'addColumnDraft',schema:tab.schema,table:tab.table,column:{...draft.column,name:draft.column.name.trim()},key:draft.key,position:caps.insertPosition?draft.position:null};
  };
  const saveAdd=async()=>{
    if(!canEdit)throw Error(tr("当前表不可修改"));
    setFlagsBusy(true);
    try{await api.ddlApply(tab.sessionId,tab.database,addSpec(),true);setDraft(null);onChanged();}
    finally{setFlagsBusy(false);}
  };
  usePendingEdit({tabId:tab.id,sessionId:tab.sessionId,label:tr("新增列"),save:saveAdd,discard:()=>setDraft(null),preview:()=>api.ddlPreview(tab.sessionId,tab.database,addSpec()),busy:()=>flagsBusy},!!draft,tab.id+':add-column');

  const moveColumn = async (column: ColumnMeta, direction: -1 | 1) => {
    const names = detail.columns.map((item) => item.name);
    const index = names.indexOf(column.name);
    const target = index + direction;
    if (target < 0 || target >= names.length) return;
    const rest = names.filter((name) => name !== column.name);
    const position: ColumnPosition = {
      first: target === 0,
      after: target > 0 ? rest[target - 1] : null,
    };
    try {
      await api.ddlApply(tab.sessionId, tab.database, {
        type: "moveColumn",
        schema: tab.schema,
        table: tab.table,
        column: column.name,
        position,
      });
      notify.success(tr("列顺序已调整"), column.name);
      onChanged();
    } catch (error) {
      notify.error(error, tr("调整列顺序失败"));
    }
  };

  const renderAddRow = () => {
    if(!draft)return null;
    const c=draft.column;
    const meta:ColumnMeta={name:c.name,ordinal:addIndex+1,rawType:c.dataType,canonical:{kind:'unknown',raw:c.dataType},nullable:c.nullable,autoIncrement:c.autoIncrement,unsigned:c.unsigned,comment:c.comment};
    return <InlineColumnRow key={c.id} column={meta} engine={engine} catalog={typeCatalog.catalog} creating adding initialActive={tr("字段名")} ariaPrefix={tr("新增列")}
      primary={c.primaryKey} singlePrimary={c.primaryKey} disabled={!canEdit||flagsBusy} deleteDisabled={flagsBusy}
      edit={{...c,newName:c.name}} onEdit={patch=>setDraft(old=>old?{...old,column:updateColumnDraft(old.column,patch)}:old)}
      identityDisabledReason={engine==='sqlite'?tr("SQLite 追加列不能设置自动增长，需要重建表"):engine==='mysql'&&detail.columns.some(c=>c.autoIncrement)?tr("此表已有自动增长字段"):undefined}
      keyText={{none:tr("无"),primary:tr("主键"),index:tr("索引"),unique:tr("唯一")}[draft.key]} keyControl={<Select size="small" aria-label={tr("新增列 键")} value={draft.key} disabled={!canEdit||flagsBusy}
        onChange={(_,d)=>setDraft(old=>old?{...old,key:d.value as AddDraft['key'],column:updateColumnDraft(old.column,{primaryKey:d.value==='primary'})}:old)}>
        <option value="none">{tr("无")}</option><option value="primary" disabled={engine==='sqlite'||detail.primaryKey.length>0}>{tr("主键")}</option><option value="index">{tr("索引")}</option><option value="unique">{tr("唯一")}</option>
      </Select>}
      onDelete={()=>setDraft(null)} onContextMenu={e=>e.preventDefault()}/>;
  };

  const rows: React.ReactNode[] = [];
  detail.columns.forEach((column, index) => {
    if (draft && addIndex === index) rows.push(renderAddRow());
    rows.push(<InlineColumnRow key={column.name} highlighted={highlightedColumn===column.name} column={column} engine={engine} catalog={typeCatalog.catalog} singlePrimary={detail.primaryKey.length===1} deleteDisabled={dirtyFlags} edit={flags[column.name]} primary={detail.primaryKey.includes(column.name)} disabled={!canEdit||flagsBusy||!!draft} onEdit={patch=>setFlags(old=>({...old,[column.name]:{...(old[column.name]??{nullable:column.nullable}),...patch}}))} onDelete={()=>{if(!dirtyFlags)setDropColumn(column);}} onContextMenu={event=>{event.preventDefault();setRowMenu({x:event.clientX,y:event.clientY,column});}}/>);
  });
  if (draft && addIndex >= detail.columns.length) rows.push(renderAddRow());

  return (
    <div className={mergeClasses(styles.schemaPanel, "dw-schema-panel")}>
      {canEdit && (
        <TableListToolbar className="dw-schema-toolbar" actions={
          <>
            <Button size="small" icon={<DismissRegular />} disabled={(!dirtyFlags && !draft) || flagsBusy} onClick={() => {
              setFlags({});
              setDraft(null);
            }}>{tr("废弃")}</Button>
            <Button size="small" appearance="primary" icon={<CheckmarkRegular />}
              disabled={flagsBusy || (!dirtyFlags && !draft) || (draft !== null && !draft.column.name.trim())}
              onClick={() => setFlagsOpen(true)}>{tr("保存")}</Button>
            <Button size="small" icon={<DeleteRegular />} disabled={dirtyFlags || flagsBusy || draft !== null}
              onClick={() => setDropTable(true)}>{tr("删除表")}</Button>
          </>
        }>
          <Button size="small" icon={<AddRegular />} disabled={draft !== null || dirtyFlags || flagsBusy}
            onClick={() => startAdd({ first: false, after: detail.columns[detail.columns.length - 1]?.name ?? null })}>{tr("添加列")}</Button>
          <Button size="small" icon={<ArrowClockwiseRegular />} disabled={typeCatalog.loading}
            title={typeCatalog.error ?? tr("服务器类型：{0}", typeCatalog.catalog?.serverVersion ?? tr("未读取"))}
            onClick={typeCatalog.refresh}>{tr("刷新类型")}</Button>
          <span className={styles.addHint}>{tr("双击单元格编辑，保存后生效")}</span>
          {typeCatalog.error && <span className={styles.addHint} title={typeCatalog.error}>{tr("类型未核验")}</span>}
        </TableListToolbar>
      )}
      <SchemaListSurface ref={rootRef}>
        {engine === "sqlite" && <InfoHint label={tr("SQLite 类型说明")}>{tr("声明类型直接来自 SQLite 元数据；varchar(256) 等声明按类型亲和性处理，不自动限制文本长度。")}</InfoHint>}
        <Table kind="structure" engine={engine} className={"dw-schema-list dw-inline-columns"+(engine!=="mysql"?" dw-inline-columns-standard":"")} size="extra-small" aria-label={tr("列信息")}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell style={{ width: 36 }}>#</TableHeaderCell>
              <TableHeaderCell>{tr("名称")}</TableHeaderCell>
              <TableHeaderCell>{engine === "sqlite" ? tr("声明类型") : tr("类型")}</TableHeaderCell>
              <TableHeaderCell>{tr("长度/集合")}</TableHeaderCell>
              <TableHeaderCell style={{ width: 60 }}>{tr("可空")}</TableHeaderCell>
              {caps.unsigned&&<TableHeaderCell style={{width:76}}>{tr("无符号")}</TableHeaderCell>}
              <TableHeaderCell>{tr("默认值")}</TableHeaderCell>
              <TableHeaderCell style={{width:76}}>{tr("自动增长")}</TableHeaderCell>{caps.onUpdate&&<TableHeaderCell>ON UPDATE</TableHeaderCell>}
              <TableHeaderCell style={{width:76}}>{tr("键")}</TableHeaderCell>
              <TableHeaderCell>{tr("注释")}</TableHeaderCell>
              <TableHeaderCell className="dw-schema-actions">{tr("操作")}</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>{rows}</TableBody>
        </Table>
      </SchemaListSurface>

      <ConfirmSqlDialog open={flagsOpen} title={draft?tr("添加列"):tr("保存列属性")} sessionId={tab.sessionId} tabId={tab.id} warning={engine==="sqlite"?tr("SQLite 修改类型、默认值或可空性时会在事务内重建表；保留原约束、索引和触发器，数据不兼容时整批回滚。"):engine==="dameng"?tr("达梦 DDL 可能隐式提交；多条变更中途失败时，已执行部分可能保留，请刷新核对。"):tr("类型或可空性变更可能因现有数据不兼容而失败，并可能重建或锁定表。")} loadPreview={()=>api.ddlPreview(tab.sessionId,tab.database,draft?addSpec():flagSpec)} onApply={draft?saveAdd:saveFlags} onClose={()=>setFlagsOpen(false)} onDone={()=>setFlagsOpen(false)}/>
      {rowMenu && (
        <ContextMenuPortal>
          <div
            className={styles.menuOverlay}
            onClick={() => setRowMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setRowMenu(null);
            }}
          />
          <ContextMenuSurface className={`${styles.menu} dw-context-menu`} x={rowMenu.x} y={rowMenu.y}>
            <MenuList>
              <MenuItem icon={<CopyRegular />} onClick={()=>{void navigator.clipboard.writeText(rowMenu.column.name).catch(error=>notify.error(error,tr("复制失败")));setRowMenu(null);}}>{tr("复制字段名")}</MenuItem>
              {canEdit && (
                <>
                  {caps.insertPosition ? <>
                  <MenuItem
                    disabled={dirtyFlags||flagsBusy||!!draft}
                    icon={<AddRegular />}
                    onClick={() => {
                      const index = detail.columns.findIndex(
                        (item) => item.name === rowMenu.column.name,
                      );
                      startAdd({
                        first: index === 0,
                        after: index > 0 ? detail.columns[index - 1].name : null,
                      });
                      setRowMenu(null);
                    }}
                  >{tr("在上方添加")}</MenuItem>
                  <MenuItem
                    disabled={dirtyFlags||flagsBusy||!!draft}
                    icon={<AddRegular />}
                    onClick={() => {
                      startAdd({ first: false, after: rowMenu.column.name });
                      setRowMenu(null);
                    }}
                  >{tr("在下方添加")}</MenuItem>
                  </> : <MenuItem disabled={dirtyFlags||flagsBusy||!!draft} icon={<AddRegular />} onClick={()=>{startAdd({first:false,after:detail.columns[detail.columns.length-1]?.name??null});setRowMenu(null);}}>{tr("追加列")}</MenuItem>}
                  <MenuDivider />
                  <MenuItem
                    icon={<ArrowUpRegular />}
                    disabled={
                      dirtyFlags||flagsBusy||!!draft||!supportsMove ||
                      detail.columns.findIndex((item) => item.name === rowMenu.column.name) === 0
                    }
                    title={supportsMove ? undefined : tr("该数据库不支持调整列顺序")}
                    onClick={() => {
                      void moveColumn(rowMenu.column, -1);
                      setRowMenu(null);
                    }}
                  >{tr("向上移动")}</MenuItem>
                  <MenuItem
                    icon={<ArrowDownRegular />}
                    disabled={
                      dirtyFlags||flagsBusy||!!draft||!supportsMove ||
                      detail.columns.findIndex((item) => item.name === rowMenu.column.name) ===
                        detail.columns.length - 1
                    }
                    title={supportsMove ? undefined : tr("该数据库不支持调整列顺序")}
                    onClick={() => {
                      void moveColumn(rowMenu.column, 1);
                      setRowMenu(null);
                    }}
                  >{tr("向下移动")}</MenuItem>
                  <MenuDivider />
                  <MenuItem
                    disabled={dirtyFlags||flagsBusy||!!draft}
                    icon={<DeleteRegular />}
                    onClick={() => {
                      setDropColumn(rowMenu.column);
                      setRowMenu(null);
                    }}
                  >{tr("移除")}</MenuItem>
                  <MenuDivider />
                  <MenuItem icon={<AddRegular />} disabled={dirtyFlags||flagsBusy||!!draft} onClick={()=>{setColumnIndex({selectedColumns:[rowMenu.column.name]});setRowMenu(null);}}>{tr("创建索引")}</MenuItem>
                  <Menu>
                    <MenuTrigger disableButtonEnhancement><MenuItem icon={<LinkRegular />} disabled={dirtyFlags||flagsBusy||!!draft}>{tr("加入索引")}</MenuItem></MenuTrigger>
                    <MenuPopover><MenuList>
                      {(detail.indexes??[]).filter(i=>!i.primary&&!i.editUnsupportedReason&&!i.comment&&(!i.method||i.method.toUpperCase()==='BTREE')&&i.columns.every(c=>!c.prefixLen&&detail.columns.some(v=>v.name===c.name))&&!i.columns.some(c=>c.name===rowMenu.column.name)).map(i=><MenuItem icon={<LinkRegular />} key={i.name} onClick={()=>{setColumnIndex({initial:i,selectedColumns:[...i.columns.map(c=>c.name),rowMenu.column.name]});setRowMenu(null);}}>{i.name}</MenuItem>)}
                      <MenuItem icon={<InfoRegular />} disabled>{tr("仅支持未包含此列的普通或唯一 B-tree 索引")}</MenuItem>
                    </MenuList></MenuPopover>
                  </Menu>
                </>
              )}
            </MenuList>
          </ContextMenuSurface>
        </ContextMenuPortal>
      )}

      {columnIndex&&<IndexDialog open sessionId={tab.sessionId} database={tab.database} schema={tab.schema} table={tab.table} columns={detail.columns} initial={columnIndex.initial} selectedColumns={columnIndex.selectedColumns} onClose={()=>setColumnIndex(null)} onDone={onChanged}/>}
      {dropColumn && (
        <ConfirmSqlDialog
          open
          title={tr("删除列 · {0}", dropColumn.name)}
          sessionId={tab.sessionId}
          warning={tr("将删除列 {0} 及其数据，且不可恢复。", dropColumn.name)}
          loadPreview={() =>
            api.ddlPreview(tab.sessionId, tab.database, {
              type: "dropColumn",
              schema: tab.schema,
              table: tab.table,
              column: dropColumn.name,
            })
          }
          onApply={async () => {
            await api.ddlApply(
              tab.sessionId,
              tab.database,
              {
                type: "dropColumn",
                schema: tab.schema,
                table: tab.table,
                column: dropColumn.name,
              },
              true,
            );
            notify.success(tr("列已删除"), dropColumn.name);
          }}
          onClose={() => setDropColumn(null)}
          onDone={onChanged}
        />
      )}

      {dropTable && (
        <ConfirmSqlDialog
          open
          title={tr("删除表 · {0}", tab.table)}
          sessionId={tab.sessionId}
          warning={tr("将删除表 {0} 及其全部数据，且不可恢复。", tab.table)}
          loadPreview={() =>
            api.ddlPreview(tab.sessionId, tab.database, {
              type: "dropTable",
              schema: tab.schema,
              table: tab.table,
            })
          }
          onApply={async () => {
            await api.ddlApply(
              tab.sessionId,
              tab.database,
              { type: "dropTable", schema: tab.schema, table: tab.table },
              true,
            );
            notify.success(tr("表已删除"), tab.table);
          }}
          onClose={() => setDropTable(false)}
          onDone={() => {
            onDropped?.();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

export function IndexesPanel({
  engine,
  tab,
  detail,
  readOnly,
  onChanged,
  onColumnClick,
}: PanelProps) {
  const styles = useStyles();
  const notify = useNotify();
  const [indexDialog, setIndexDialog] = useState<{ initial?: IndexMeta } | null>(null);
  const [dropIndex, setDropIndex] = useState<IndexMeta | null>(null);
  const [indexDefinition, setIndexDefinition] = useState<IndexMeta | null>(null);
  const [indexMenu, setIndexMenu] = useState<{index: IndexMeta; x: number; y: number} | null>(null);
  const canEdit = !readOnly && detail.kind === "table";

  return (
    <div className={mergeClasses(styles.schemaPanel, "dw-schema-panel")}>
      {detail.kind === "table" && <TableListToolbar className="dw-schema-toolbar">
        <span title={readOnly ? tr("当前会话为只读模式") : undefined}>
          <Button disabled={!canEdit} size="small" icon={<AddRegular />} onClick={() => setIndexDialog({})}>{tr("新建索引")}</Button>
        </span>
      </TableListToolbar>}
      <SchemaListSurface>
        {detail.indexes.length === 0 ? (
          <div className={styles.empty}>{tr("无索引")}</div>
        ) : (
          <Table kind="indexes" engine={engine} className="dw-schema-list" size="extra-small" aria-label={tr("索引信息")}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell>{tr("名称")}</TableHeaderCell>
                <TableHeaderCell>{tr("类型")}</TableHeaderCell>
                <TableHeaderCell>{tr("列")}</TableHeaderCell>
                <TableHeaderCell>{tr("方法")}</TableHeaderCell>
                {canEdit && <TableHeaderCell className="dw-schema-actions">{tr("操作")}</TableHeaderCell>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.indexes.map((index: IndexMeta) => (
                <TableRow key={index.name} onContextMenu={event => { event.preventDefault(); setIndexMenu({index, x: event.clientX, y: event.clientY}); }}>
                  <TableCell>
                    {index.definition
                      ? <button type="button" className="dw-metadata-column-link" title={tr("查看索引定义")}
                          onClick={() => setIndexDefinition(index)}>{index.name}</button>
                      : <span className={styles.mono}>{index.name}</span>}
                  </TableCell>
                  <TableCell>
                    <MetadataTag category="index" value={index.primary ? tr("主键") : index.unique ? tr("唯一") : tr("普通")} />
                  </TableCell>
                  <TableCell className="dw-index-columns">
                    <span className={styles.mono}>
                      <TypedColumns
                        onColumnClick={onColumnClick}
                        names={index.columns.map(c => c.name)}
                        columns={detail.columns}
                        suffixes={index.columns.map(c => `${c.prefixLen ? `(${c.prefixLen})` : ""}${c.desc ? " DESC" : ""}`)}
                      />
                    </span>
                  </TableCell>
                  <TableCell><MetadataTag category="method" value={index.method ?? ""} /></TableCell>
                  {canEdit && (
                    <TableCell className="dw-schema-actions">
                      {!index.primary && (
                        <span className="dw-schema-action-row">
                          <Button
                            appearance="subtle"
                            size="small"
                            icon={<EditRegular />}
                            aria-label={tr("编辑索引")}
                            disabled={Boolean(index.editUnsupportedReason)}
                            title={index.editUnsupportedReason ?? undefined}
                            onClick={() => setIndexDialog({ initial: index })}
                          />
                          <Button
                            appearance="subtle"
                            size="small"
                            icon={<DeleteRegular />}
                            aria-label={tr("删除索引")}
                            onClick={() => setDropIndex(index)}
                          />
                        </span>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SchemaListSurface>

      {indexMenu && <ContextMenuPortal>
        <div className={styles.menuOverlay} onClick={() => setIndexMenu(null)} onContextMenu={event => { event.preventDefault(); setIndexMenu(null); }} />
        <ContextMenuSurface className={`${styles.menu} dw-context-menu`} x={indexMenu.x} y={indexMenu.y}>
          <MenuList>
            {indexMenu.index.definition && <MenuItem icon={<CodeRegular />} onClick={() => {
              setIndexDefinition(indexMenu.index); setIndexMenu(null);
            }}>{tr("查看索引定义")}</MenuItem>}
            <MenuItem icon={<CopyRegular />} onClick={() => { void navigator.clipboard.writeText(indexMenu.index.name).catch(error => notify.error(error, tr("复制失败"))); setIndexMenu(null); }}>{tr("复制索引名称")}</MenuItem>
            <MenuItem icon={<CopyRegular />} onClick={() => { void navigator.clipboard.writeText(indexMenu.index.columns.map(c => c.name).join(", ")).catch(error => notify.error(error, tr("复制失败"))); setIndexMenu(null); }}>{tr("复制列名")}</MenuItem>
            <MenuDivider />
            <MenuItem icon={<EditRegular />} disabled={!canEdit || indexMenu.index.primary || Boolean(indexMenu.index.editUnsupportedReason)} title={indexMenu.index.editUnsupportedReason ?? undefined} onClick={() => { setIndexDialog({initial: indexMenu.index}); setIndexMenu(null); }}>{tr("编辑索引")}</MenuItem>
            <MenuItem icon={<DeleteRegular />} disabled={!canEdit || indexMenu.index.primary} onClick={() => { setDropIndex(indexMenu.index); setIndexMenu(null); }}>{tr("删除索引")}</MenuItem>
          </MenuList>
        </ContextMenuSurface>
      </ContextMenuPortal>}
      {indexDialog && (
        <IndexDialog
          open
          sessionId={tab.sessionId}
          database={tab.database}
          schema={tab.schema}
          table={tab.table}
          columns={detail.columns}
          initial={indexDialog.initial}
          onClose={() => setIndexDialog(null)}
          onDone={onChanged}
        />
      )}

      {indexDefinition?.definition && <ConfirmSqlDialog open informativeOnly title={tr("索引定义 · {0}", indexDefinition.name)}
        loadPreview={async () => [indexDefinition.definition!]} onApply={async () => {}} onDone={() => {}}
        onClose={() => setIndexDefinition(null)} />}
      {dropIndex && (
        <ConfirmSqlDialog
          open
          title={tr("删除索引 · {0}", dropIndex.name)}
          sessionId={tab.sessionId}
          description={tr("索引 {0} 将被删除，不影响表数据。", dropIndex.name)}
          loadPreview={() =>
            api.ddlPreview(tab.sessionId, tab.database, {
              type: "dropIndex",
              schema: tab.schema,
              table: tab.table,
              name: dropIndex.name,
            })
          }
          onApply={async () => {
            await api.ddlApply(tab.sessionId, tab.database, {
              type: "dropIndex",
              schema: tab.schema,
              table: tab.table,
              name: dropIndex.name,
            });
            notify.success(tr("索引已删除"), dropIndex.name);
          }}
          onClose={() => setDropIndex(null)}
          onDone={onChanged}
        />
      )}
    </div>
  );
}

export function ForeignKeysPanel({
  tab,
  detail,
  engine,
  readOnly,
  onChanged,
  onColumnClick,
}: PanelProps) {
  const styles = useStyles();
  const notify = useNotify();
  const [fkDialog, setFkDialog] = useState<{ initial?: ForeignKeyMeta } | null>(null);
  const [dropFk, setDropFk] = useState<ForeignKeyMeta | null>(null);
  const [fkMenu, setFkMenu] = useState<{ x: number; y: number; name?: string } | null>(null);
  const referenceColumns = useReferenceColumns(tab, detail);
  const editDisabledReason = readOnly ? tr("当前会话为只读模式")
    : engine === "sqlite" ? tr("SQLite 修改外键需要重建表")
    : detail.kind !== "table" ? tr("视图不支持修改外键") : undefined;
  const canEdit = !editDisabledReason;
  const selectedForeignKey = detail.foreignKeys.find(fk => fk.name === fkMenu?.name);

  const showForeignKeyMenu = (event: React.MouseEvent, name?: string) => {
    event.preventDefault();
    event.stopPropagation();
    setFkMenu({ x: event.clientX, y: event.clientY, name });
  };

  const navigateReference = (fk:ForeignKeyMeta, name:string) => {
    const database=fk.refDatabase??tab.database,schema=fk.refSchema??tab.schema??null;
    if(database===tab.database&&schema===(tab.schema??null)&&fk.refTable===tab.table&&name&&onColumnClick){onColumnClick(name);return;}
    useTabStore.getState().openTable({sessionId:tab.sessionId,database,schema,table:fk.refTable},"structure",name);
  };

  return (
    <div className={mergeClasses(styles.schemaPanel, "dw-schema-panel")}>
      <TableListToolbar className="dw-schema-toolbar">
        <span title={editDisabledReason}>
          <Button disabled={!canEdit} size="small" icon={<AddRegular />} onClick={() => setFkDialog({})}>{tr("添加外键")}</Button>
        </span>
        {!readOnly && detail.kind === "table" && engine === "sqlite" && (
          <span className={styles.muted}>{tr("SQLite 不支持 ALTER 外键，需重建表")}</span>
        )}
      </TableListToolbar>
      <SchemaListSurface onContextMenu={showForeignKeyMenu}>
        {detail.foreignKeys.length === 0 ? (
          <div className={styles.empty}>{tr("无外键")}</div>
        ) : (
          <Table kind="foreignKeys" engine={engine} className="dw-schema-list" size="extra-small" aria-label={tr("外键信息")}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell>{tr("名称")}</TableHeaderCell>
                <TableHeaderCell>{tr("列")}</TableHeaderCell>
                <TableHeaderCell>{tr("引用")}</TableHeaderCell>
                <TableHeaderCell>{tr("删除规则")}</TableHeaderCell>
                <TableHeaderCell>{tr("更新规则")}</TableHeaderCell>
                {canEdit && <TableHeaderCell className="dw-schema-actions">{tr("操作")}</TableHeaderCell>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.foreignKeys.map((fk: ForeignKeyMeta) => (
                <TableRow key={fk.name} onContextMenu={event => showForeignKeyMenu(event, fk.name)}>
                  <TableCell>
                    <span className={styles.mono}>{fk.name}</span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.mono}><TypedColumns names={fk.columns} columns={detail.columns} onColumnClick={onColumnClick}/></span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.mono}>
                      <button type="button" className="dw-metadata-column-link" aria-label={tr("打开引用表 {0} 的结构", fk.refTable)} title={tr("打开引用表 {0} 的结构", fk.refTable)} onClick={()=>navigateReference(fk,fk.refColumns[0]??"")}>{fk.refSchema ?? fk.refDatabase ? `${fk.refSchema ?? fk.refDatabase}.` : ""}{fk.refTable}</button>(<TypedColumns names={fk.refColumns} columns={referenceColumns(fk)} onColumnClick={name=>navigateReference(fk,name)} linkLabel={name=>tr("在引用表 {0} 的结构中定位字段 {1}", fk.refTable, name)}/>)
                    </span>
                  </TableCell>
                  <TableCell><MetadataTag category="rule" value={fk.onDelete} /></TableCell>
                  <TableCell><MetadataTag category="rule" value={fk.onUpdate} /></TableCell>
                  {canEdit && (
                    <TableCell className="dw-schema-actions">
                      <span className="dw-schema-action-row">
                      <Button
                        appearance="subtle"
                        size="small"
                        icon={<EditRegular />}
                        aria-label={tr("编辑外键")}
                        onClick={() => setFkDialog({ initial: fk })}
                      />
                      <Button
                        appearance="subtle"
                        size="small"
                        icon={<DeleteRegular />}
                        aria-label={tr("删除外键")}
                        onClick={() => setDropFk(fk)}
                      />
                      </span>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SchemaListSurface>

      {fkMenu && (
        <ActionContextMenu x={fkMenu.x} y={fkMenu.y} label={tr("外键右键菜单")} onClose={() => setFkMenu(null)}>
          <MenuItem icon={<AddRegular />} disabled={!canEdit} title={editDisabledReason} onClick={() => setFkDialog({})}>{tr("添加外键")}</MenuItem>
          {selectedForeignKey && (
            <>
              <MenuItem icon={<EditRegular />} disabled={!canEdit} title={editDisabledReason}
                onClick={() => setFkDialog({ initial: selectedForeignKey })}>{tr("编辑外键")}</MenuItem>
              <MenuDivider />
              <MenuItem icon={<DeleteRegular />} disabled={!canEdit} title={editDisabledReason}
                onClick={() => setDropFk(selectedForeignKey)}>{tr("删除外键")}</MenuItem>
            </>
          )}
        </ActionContextMenu>
      )}

      {fkDialog && (
        <ForeignKeyDialog
          open
          sessionId={tab.sessionId}
          database={tab.database}
          schema={tab.schema}
          table={tab.table}
          columns={detail.columns}
          initial={fkDialog.initial}
          onClose={() => setFkDialog(null)}
          onDone={onChanged}
        />
      )}

      {dropFk && (
        <ConfirmSqlDialog
          open
          title={tr("删除外键 · {0}", dropFk.name)}
          sessionId={tab.sessionId}
          description={tr("外键 {0} 将被删除，不删除数据。", dropFk.name)}
          loadPreview={() =>
            api.ddlPreview(tab.sessionId, tab.database, {
              type: "dropForeignKey",
              schema: tab.schema,
              table: tab.table,
              name: dropFk.name,
            })
          }
          onApply={async () => {
            await api.ddlApply(tab.sessionId, tab.database, {
              type: "dropForeignKey",
              schema: tab.schema,
              table: tab.table,
              name: dropFk.name,
            });
            notify.success(tr("外键已删除"), dropFk.name);
          }}
          onClose={() => setDropFk(null)}
          onDone={onChanged}
        />
      )}
    </div>
  );
}

export function DdlPanel({ detail, engine, onOpenQuery }: { detail: TableMeta; engine: Engine; onOpenQuery?: (sql:string)=>void }) {
  const styles = useStyles();
  const notify = useNotify();
  const theme = useEditorTheme();
  const {sql: ddl, warnings} = ddlContent(engine, detail);
  return (
    <div className={`${styles.wrap} dw-ddl-panel`}>
      <div className={styles.toolbar}>
        <span className={styles.sectionTitle} style={{marginBottom:0}}><CodeRegular fontSize={16} />DDL</span>
        <span className={styles.spacer}/>
        <Button size="small" icon={<CopyRegular/>} disabled={!ddl} onClick={()=>{if(ddl)void api.clipboardWriteText(ddl).then(()=>notify.success(tr("DDL 已复制"))).catch(e=>notify.error(e,tr("复制失败")));}}>{tr("复制 DDL")}</Button>
        {onOpenQuery && <Button size="small" icon={<CodeRegular/>} disabled={!ddl} onClick={()=>{if(ddl)onOpenQuery(ddl);}}>{tr("在查询页打开")}</Button>}
      </div>
      {!!warnings.length && <div role="alert" style={{fontSize:12,lineHeight:"18px",padding:"4px 8px",marginBottom:8,maxHeight:90,overflow:"auto",border:`1px solid ${tokens.colorPaletteDarkOrangeBorder2}`,borderRadius:4,color:tokens.colorPaletteDarkOrangeForeground1}}>
        {warnings.map((message,index)=><div key={index}>{message}</div>)}
      </div>}
      {ddl ? (
        <div className="dw-ddl-editor"><Editor language={sqlLanguage(engine)} theme={theme.name} beforeMount={m=>{ensureSqlLanguage(m,engine);theme.beforeMount(m);}}
          value={ddl} options={{ ariaLabel: detail.kind==="view"?tr("视图 DDL（只读）"):tr("表 DDL（只读）"), readOnly: true, domReadOnly: true,
            minimap: { enabled: false }, fontSize: 13, lineNumbers: "on", scrollBeyondLastLine: false,
            automaticLayout: true, wordWrap: "on", tabSize: 2 }} /></div>
      ) : (
        <div className={styles.empty}>
          {engine === "dameng" ? tr("服务器未返回原生 DDL，已停用通用重建；可在「结构」页查看元数据。") : tr("服务器未返回视图定义，请确认查看定义的权限后刷新元数据；结果列信息可在「结构」页查看。")}
        </div>
      )}
    </div>
  );
}
