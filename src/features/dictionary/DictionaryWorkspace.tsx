import { tr, appLanguage } from "../../i18n";
import {useSessionStore} from '../../stores/useSessionStore';
import {ResizableSchemaTable,ResizableHeaderCell} from '../table/ResizableSchemaTable';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Button,Checkbox,Dialog,DialogActions,DialogBody,DialogContent,DialogSurface,DialogTitle,Input,Select,Spinner,Textarea} from '@fluentui/react-components';
import {ArrowClockwiseRegular,ArrowDownloadRegular,DismissRegular,SaveRegular,TableRegular} from '@fluentui/react-icons';
import {save} from '@tauri-apps/plugin-dialog';
import {api} from '../../ipc';
import {trackedInvoke} from '../../ipc/taskInvoke';
import type {TableRef} from '../../ipc/types';
import {useTabStore,type DictionaryTab} from '../../stores/useTabStore';
import {usePendingEdit} from '../../stores/useEditGuard';
import {ResizeHandle} from '../../app/ResizeHandle';
import {useShortcut} from '../../app/shortcuts';
import {DdlPanel} from '../table/StructurePanel';
import {fieldTypeStyle} from '../grid/valueColor';
import {columnNote,emptyNotes,exportDocument,matches,missing,noteFor,objectKey,objectLabel,parseNotes,references,type Notes,type Snapshot} from './model';
import './dictionary.css';

const errorText=(e:unknown)=>String((e as {message?:string})?.message??e);
const minimumListWidth = 132;
const defaultListWidth = 218;
const maximumListWidth = 480;
const minimumDetailWidth = 260;
export function DictionaryWorkspace({tab,active}:{tab:DictionaryTab;active:boolean}){
 const session=useSessionStore(s=>s.sessions.find(v=>v.id===tab.sessionId));
 const canAccess=(database:string)=>!session?.allowedDatabases||session.allowedDatabases.includes(database);
 const [catalog,setCatalog]=useState<TableRef[]>([]),[snapshot,setSnapshot]=useState<Snapshot|null>(null),[notes,setNotes]=useState<Notes>(emptyNotes),[baseline,setBaseline]=useState(JSON.stringify(emptyNotes())),[notesValid,setNotesValid]=useState(true);
 const [busy,setBusy]=useState(false),[saving,setSaving]=useState(false),[exporting,setExporting]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [search,setSearch]=useState(''),[group,setGroup]=useState<string|undefined>(),[onlyMissing,setOnlyMissing]=useState(false),[selected,setSelected]=useState(''),[view,setView]=useState('columns');
 const [columnPage,setColumnPage]=useState(0);
 const bodyRef = useRef<HTMLDivElement>(null);
 const [bodyWidth, setBodyWidth] = useState(0);
 const [listWidth, setListWidth] = useState(defaultListWidth);
 const maxListWidth = bodyWidth
   ? Math.max(minimumListWidth, Math.min(maximumListWidth, bodyWidth - minimumDetailWidth))
   : maximumListWidth;
 const narrow = bodyWidth > 0 && bodyWidth < minimumListWidth + minimumDetailWidth;
 const actualListWidth = Math.min(listWidth, maxListWidth);
 useEffect(() => {
   const body = bodyRef.current;
   if (!body) return;
   const measure = () => setBodyWidth(body.clientWidth);
   measure();
   const observer = new ResizeObserver(measure);
   observer.observe(body);
   return () => observer.disconnect();
 }, []);
 const [picker,setPicker]=useState(false),[checked,setChecked]=useState<string[]>([]),[pickerSearch,setPickerSearch]=useState(''),[format,setFormat]=useState('md'),[exportScope,setExportScope]=useState('loaded'),[editing,setEditing]=useState<string|null>(null);
 const alive=useRef(true),epoch=useRef(0),notesRef=useRef(notes),savedRef=useRef(baseline),snapshotRef=useRef(snapshot);notesRef.current=notes;savedRef.current=baseline;snapshotRef.current=snapshot;
 const settingKey=JSON.stringify(['dictionary-notes-v1',tab.sessionId,tab.database]);
 const dirty=JSON.stringify(notes)!==baseline;
 const persist=async()=>{if(!notesValid)throw Error(tr("本地说明损坏，未覆盖原记录"));const value=JSON.stringify(notesRef.current);if(new TextEncoder().encode(value).byteLength>2*1024*1024)throw Error(tr("本地说明超过 2 MiB，请缩小范围"));setSaving(true);try{await api.settingsSet(settingKey,value);if(alive.current){setBaseline(value);setMessage(tr("业务分组和说明已保存到本地"));}}finally{if(alive.current)setSaving(false);}};
 usePendingEdit({tabId:tab.id,sessionId:tab.sessionId,label:tr("数据字典分组与本地说明"),local:true,save:persist,discard:()=>setNotes(parseNotes(savedRef.current)),busy:()=>saving||exporting},dirty);
 const run=async(work:()=>Promise<void>)=>{setError('');try{await work();}catch(e){if(alive.current)setError(errorText(e));}};
 useShortcut('save',()=>{if(!notesValid||saving)return;void run(persist);},active,25);
 const load=useCallback(async(list:TableRef[],wanted:string[],focus?:string)=>{
  const objects=references(list,wanted);if(!objects.length){setMessage(tr("请选择要采集的表或视图"));return;}
  const token=++epoch.current;setBusy(true);setError('');
  try{const value=await trackedInvoke<Snapshot>('dictionary_collect',{sessionId:tab.sessionId,database:tab.database,objects,originTabId:tab.id});if(alive.current&&token===epoch.current){setSnapshot(value);setSelected(current=>focus&&value.items.some(i=>objectKey(i)===focus)?focus:value.items.some(i=>objectKey(i)===current)?current:objectKey(value.items[0]));setChecked(value.items.map(objectKey));setMessage(value.items.some(i=>i.error)?tr("部分对象采集失败，已逐项标记；请重试或调整导出范围"):tr("结构已采集；搜索只检查已载入对象"));setPicker(false);}}
  catch(e){if(alive.current&&token===epoch.current)setError(errorText(e));}finally{if(alive.current&&token===epoch.current)setBusy(false);}
 },[tab.sessionId,tab.database,tab.id]);
 useEffect(()=>{alive.current=true;let valid=true;setBusy(true);void(async()=>{try{const [list,raw]=await Promise.all([api.listTables(tab.sessionId,tab.database),api.settingsGet(settingKey)]);if(!valid)return;setCatalog(list);if(raw){try{const parsed=parseNotes(raw);setNotes(parsed);setBaseline(JSON.stringify(parsed));}catch(e){setNotesValid(false);setError(errorText(e)+tr("，保留原记录，本地说明暂不可编辑"));}}
  const focus=tab.focus?objectKey({name:tab.focus.table,schema:tab.focus.schema}):undefined;const wanted=focus?list.filter(i=>objectKey(i)===focus).map(objectKey):list.length<=50?list.map(objectKey):[];setChecked(wanted);if(wanted.length)await load(list,wanted,focus);else{setBusy(false);setPicker(true);}}
  catch(e){if(valid){setError(errorText(e));setBusy(false);}}})();return()=>{valid=false;alive.current=false;++epoch.current;};},[tab.id,tab.sessionId,tab.database,settingKey,load]);
 const focusToken=useRef(tab.focus?.token);
 useEffect(()=>{if(!tab.focus||focusToken.current===tab.focus.token||!catalog.length)return;focusToken.current=tab.focus.token;const key=objectKey({name:tab.focus.table,schema:tab.focus.schema});setSearch('');setGroup(undefined);setOnlyMissing(false);if(snapshotRef.current?.items.some(i=>objectKey(i)===key))setSelected(key);else void load(catalog,[...new Set([...(snapshotRef.current?.items.map(objectKey)??[]),key])].slice(-300),key);},[tab.focus,catalog,load]);
 const groups=useMemo(()=>[...new Set(Object.values(notes.objects).map(n=>n.group).filter(Boolean))].sort(),[notes]);
 const shown=useMemo(()=>snapshot?.items.filter(i=>matches(i,notes,search,group,onlyMissing))??[],[snapshot,notes,search,group,onlyMissing]);
 const current=shown.find(i=>objectKey(i)===selected)??shown[0],meta=current?.meta,note=current?noteFor(notes,current):null;
 useEffect(()=>setColumnPage(0),[current?.name,current?.schema,search]);
 const matchingColumns=meta?.columns.filter(c=>search.trim()&&[c.name,c.rawType,c.comment,note?columnNote(note,c.name):''].some(v=>v?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))??[];
 const fieldRows=matchingColumns.length?matchingColumns:meta?.columns??[];
 const safePage=Math.min(columnPage,Math.max(0,Math.ceil(fieldRows.length/200)-1));
 const pageColumns=fieldRows.slice(safePage*200,(safePage+1)*200);
 const totalMissing=snapshot?.items.reduce((sum,i)=>{if(!i.meta)return sum;const m=missing(i,notes);return sum+m.columns+Number(m.table);},0)??0;
 const patchNote=(patch:Partial<NonNullable<typeof note>>)=>{if(!current||!notesValid)return;const key=objectKey(current);setNotes(v=>({...v,objects:{...v.objects,[key]:{...noteFor(v,current),...patch}}}));};
 const refresh=async()=>{setBusy(true);try{const list=await api.listTables(tab.sessionId,tab.database);if(!alive.current)return;setCatalog(list);const wanted=(snapshotRef.current?.items??[]).filter(i=>list.some(t=>objectKey(t)===objectKey(i))).map(objectKey);if(wanted.length)await load(list,wanted);else{setMessage(tr("原范围已不存在，请重新选择对象"));setPicker(true);}}finally{if(alive.current)setBusy(false);}};
 const exportItems=exportScope==='filtered'?shown:snapshot?.items??[];
 const exportFile=async()=>{if(!snapshot)return;const document=exportDocument(snapshot,exportItems,notes);const path=await save({defaultPath:tr("{0}_数据字典.{1}", tab.database.replace(/[<>:"/\\|?*]/g,'_'), format),filters:[{name:format==='md'?'Markdown':format==='html'?'HTML':'Excel',extensions:[format]}]});if(!path||!alive.current)return;setExporting(true);try{const bytes=await trackedInvoke<number>('dictionary_export',{path,document,format,originTabId:tab.id,sessionId:tab.sessionId});if(alive.current)setMessage(tr("已导出 {0} 个完整对象 · {1} 字节{2}", exportItems.length, bytes.toLocaleString(appLanguage), dirty?tr("（包含未保存的本地说明）"):''));}finally{if(alive.current)setExporting(false);}};
 const resizeKind=view==='columns'?'structure':view==='indexes'?'indexes':'foreignKeys';
 const available=catalog.filter(i=>[objectLabel(i),i.comment].some(v=>v?.toLocaleLowerCase().includes(pickerSearch.toLocaleLowerCase())));
 return <section className="dw-dictionary" aria-label={tr("数据字典")}>
  <header><strong>{tr("数据字典 · ")}{tab.database}</strong><span className="dict-muted">{snapshot?.items.length??0} / {tr("{0} 个对象 · ", catalog.length)}{totalMissing}{tr(" 处缺少说明")}</span><Button size="small" icon={<TableRegular/>} disabled={busy} onClick={()=>setPicker(true)}>{tr("选择对象")}</Button><Button size="small" icon={<ArrowClockwiseRegular/>} disabled={busy} onClick={()=>void run(refresh)}>{tr("刷新结构")}</Button><Button size="small" icon={<SaveRegular/>} appearance="primary" disabled={!dirty||saving||!notesValid} onClick={()=>void run(persist)}>{tr("保存说明")}</Button><Button size="small" disabled={!dirty||saving} onClick={()=>{setNotes(parseNotes(baseline));setEditing(null);}}>{tr("废弃")}</Button></header>
  <div className="dict-toolbar"><Input size="small" aria-label={tr("搜索数据字典")} placeholder={tr("搜索已载入表、字段、类型或说明")} value={search} onChange={(_,d)=>setSearch(d.value)}/><Select size="small" aria-label={tr("业务分组筛选")} value={group===undefined?'all':JSON.stringify(group)} onChange={(_,d)=>setGroup(d.value==='all'?undefined:JSON.parse(d.value))}><option value="all">{tr("全部分组")}</option><option value={'""'}>{tr("未分组")}</option>{groups.map(g=><option key={g} value={JSON.stringify(g)}>{g}</option>)}</Select><Checkbox label={tr("仅缺少说明")} checked={onlyMissing} onChange={(_,d)=>setOnlyMissing(!!d.checked)}/><div className="dict-export"><Select size="small" aria-label={tr("字典导出范围")} value={exportScope} onChange={(_,d)=>setExportScope(d.value)}><option value="loaded">{tr("全部已载入对象")}</option><option value="filtered">{tr("当前筛选的完整对象")}</option></Select><Select size="small" aria-label={tr("字典导出格式")} value={format} onChange={(_,d)=>setFormat(d.value)}><option value="md">Markdown</option><option value="html">HTML</option><option value="xlsx">Excel</option></Select><Button size="small" icon={<ArrowDownloadRegular/>} disabled={busy||exporting||!exportItems.length} onClick={()=>void run(exportFile)}>{tr("导出 ")}{exportItems.length||''}</Button></div></div>
  {(busy||saving||exporting)&&<Spinner size="tiny" label={busy?tr("正在采集结构，可在任务中心取消"):saving?tr("正在保存本地说明"):tr("正在导出字典")}/>}{error&&<p role="alert" className="dict-error">{error}{!snapshot&&!busy&&<Button size="small" onClick={()=>void run(refresh)}>{tr("重试")}</Button>}</p>}{!notesValid&&<p role="alert" className="dict-error">{tr("本地说明格式无效，原记录已保留，本地说明暂不可编辑。")}</p>}{message&&<p role="status" className="dict-muted">{message}</p>}
  <div ref={bodyRef} className={narrow ? "dict-body dict-body-stacked" : "dict-body"}>
  <nav aria-label={tr("字典对象列表")} style={narrow ? undefined : {width: actualListWidth}}>{shown.map(i=>{const count=missing(i,notes);return <button key={objectKey(i)} className={current===i?'selected':''} onClick={()=>{setSelected(objectKey(i));setEditing(null);}}><strong>{objectLabel(i)}</strong><span>{i.error?tr("采集失败"):tr("{0} 字段 · {1}", i.meta?.columns.length??0, noteFor(notes,i).group||tr("未分组"))}</span>{i.meta&&(count.table||count.columns>0)&&<small>{Number(count.table)+count.columns}{tr(" 处缺少说明")}</small>}</button>;})}{!shown.length&&<p className="dict-muted">{snapshot?tr("没有匹配的对象"):tr("选择表或视图后采集结构")}</p>}</nav>
  {!narrow && <ResizeHandle label={tr("调整字典对象列表宽度")} value={actualListWidth} min={minimumListWidth} max={maxListWidth} onChange={setListWidth}/>}
  <main aria-label={tr("字典对象详情")}>{current&&<><div className="dict-object-heading"><strong>{objectLabel(current)}</strong><Button size="small" disabled={!meta} onClick={()=>useTabStore.getState().openTable({sessionId:tab.sessionId,database:tab.database,table:current.name,schema:current.schema},'structure')}>{tr("打开结构")}</Button></div>{current.error&&<p role="alert" className="dict-error">{tr("采集失败：{0}", current.error)}</p>}{meta&&note&&<>
   <div className="dict-info"><label>{tr("业务分组")}<Input size="small" aria-label={tr("当前对象业务分组")} list={`dictionary-groups-${tab.id}`} maxLength={100} disabled={!notesValid} value={note.group} placeholder={tr("未分组")} onChange={(_,d)=>patchNote({group:d.value})}/><datalist id={`dictionary-groups-${tab.id}`}>{groups.map(g=><option key={g} value={g}/>)}</datalist></label><span className="dict-muted">{meta.kind==='view'?tr("视图"):tr("表")}{tr(" · 数据库注释：{0}", meta.comment||tr("未提供"))}</span></div>
   <label className="dict-note">{tr("本地业务说明")}<Textarea size="small" aria-label={tr("当前对象本地业务说明")} rows={2} resize="vertical" disabled={!notesValid} value={note.note} maxLength={100000} onChange={(_,d)=>patchNote({note:d.value})}/></label>
   {snapshot?.engine==='sqlite'&&<p className="dict-muted">{tr("SQLite 没有原生表/字段注释，本地说明可用于补充业务含义。")}</p>}
   {view==='columns'&&(fieldRows.length>200||fieldRows.length!==meta.columns.length)&&<div className="dict-toolbar"><span className="dict-muted">{tr("显示 ")}{fieldRows.length?`${safePage*200+1}–${Math.min((safePage+1)*200,fieldRows.length)}`:'0'} / {fieldRows.length}{tr(" 个匹配字段 · 对象总计 ")}{meta.columns.length}{tr(" 个字段，导出始终包含完整字段")}</span><Button size="small" disabled={!safePage} onClick={()=>setColumnPage(v=>v-1)}>{tr("上一页字段")}</Button><Button size="small" disabled={(safePage+1)*200>=fieldRows.length} onClick={()=>setColumnPage(v=>v+1)}>{tr("下一页字段")}</Button></div>}
   <div className="dict-tabs" role="tablist">{[['columns',tr("字段列表")],['indexes',tr("索引")],['foreignKeys',tr("外键")],['ddl',tr("对象定义")]].map(([key,label])=><button key={key} role="tab" aria-selected={view===key} onClick={()=>{setView(key);setEditing(null);}}>{label}{key==='ddl'?'':` ${key==='columns'?meta.columns.length:key==='indexes'?meta.indexes.length:meta.foreignKeys.length}`}</button>)}</div>
   {view==='ddl'&&snapshot?.engine!=='dameng'&&!meta.rawDdl&&meta.kind==='table'&&<p className="dict-muted">{tr("定义根据元数据重建，仅供结构说明参考，不保证包含服务器全部属性。")}</p>}<div className="dict-detail-grid" role="tabpanel">{view==='columns'?<ResizableSchemaTable className="dict-fields" kind={resizeKind} scopeId="dictionary-columns" engine={snapshot?.engine??'sqlite'}>
      <thead><tr>
        <ResizableHeaderCell>#</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("字段名")}</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("类型")}</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("可空")}</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("默认值")}</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("键 / 属性")}</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("数据库注释")}</ResizableHeaderCell>
        <ResizableHeaderCell>{tr("本地说明（双击编辑）")}</ResizableHeaderCell>
      </tr></thead>
      <tbody>{pageColumns.map(c => {
        const attributes = [meta.primaryKey.includes(c.name) ? 'PK' : '', c.autoIncrement ? tr("自增") : '', c.unsigned ? tr("无符号") : ''].filter(Boolean).join(' · ');
        const localNote = columnNote(note, c.name);
        return <tr key={c.name}>
          <td>{c.ordinal}</td>
          <td><button className="dict-link" title={c.name} style={fieldTypeStyle(c.rawType,c.canonical)} onClick={()=>useTabStore.getState().openTable({sessionId:tab.sessionId,database:tab.database,table:current.name,schema:current.schema},'structure',c.name)}>{c.name}</button></td>
          <td title={c.rawType} style={fieldTypeStyle(c.rawType)}>{c.rawType}</td>
          <td>{c.nullable?tr("是"):tr("否")}</td>
          <td title={c.defaultValue ?? undefined}>{c.defaultValue??'—'}</td>
          <td title={attributes || undefined}>{attributes||'—'}</td>
          <td title={c.comment || undefined}>{c.comment||'—'}</td>
          <td tabIndex={0} aria-label={tr("本地说明 ") + c.name} title={editing===c.name ? undefined : localNote || undefined}
            onDoubleClick={()=>notesValid&&setEditing(c.name)} onKeyDown={e=>{if(e.key==='Enter'&&notesValid)setEditing(c.name);}}>
            {editing===c.name
              ? <Input size="small" autoFocus aria-label={tr("编辑说明 ") + c.name} value={localNote} maxLength={100000} onChange={(_,d)=>patchNote({columns:{...note.columns,[c.name]:d.value}})} onBlur={()=>setEditing(null)}/>
              : localNote||<span className="dict-muted">{!c.comment?.trim()?tr("缺少说明"):'—'}</span>}
          </td>
        </tr>;
      })}</tbody>
    </ResizableSchemaTable>:view==='indexes'?<ResizableSchemaTable kind={resizeKind} scopeId={'dictionary-'+view} engine={snapshot?.engine??'sqlite'}><thead><tr><ResizableHeaderCell>{tr("名称")}</ResizableHeaderCell><ResizableHeaderCell>{tr("类型")}</ResizableHeaderCell><ResizableHeaderCell>{tr("列")}</ResizableHeaderCell><ResizableHeaderCell>{tr("方法")}</ResizableHeaderCell><ResizableHeaderCell>{tr("注释 / 定义")}</ResizableHeaderCell></tr></thead><tbody>{meta.indexes.map(i=><tr key={i.name}><td>{i.name}</td><td>{i.primary?tr("主键"):i.unique?tr("唯一"):tr("普通")}</td><td>{i.columns.map((c,n)=><span key={n}>{n?', ':''}<button className="dict-link" onClick={()=>useTabStore.getState().openTable({sessionId:tab.sessionId,database:tab.database,table:current.name,schema:current.schema},'structure',c.name)}>{c.name}{c.prefixLen?`(${c.prefixLen})`:''}{c.desc?' DESC':''}</button></span>)}</td><td>{i.method||'—'}</td><td>{[i.comment,i.definition].filter(Boolean).join('\n')||'—'}</td></tr>)}</tbody></ResizableSchemaTable>:view==='foreignKeys'?<ResizableSchemaTable kind={resizeKind} scopeId={'dictionary-'+view} engine={snapshot?.engine??'sqlite'}><thead><tr><ResizableHeaderCell>{tr("名称")}</ResizableHeaderCell><ResizableHeaderCell>{tr("列")}</ResizableHeaderCell><ResizableHeaderCell>{tr("引用")}</ResizableHeaderCell><ResizableHeaderCell>{tr("删除规则")}</ResizableHeaderCell><ResizableHeaderCell>{tr("更新规则")}</ResizableHeaderCell></tr></thead><tbody>{meta.foreignKeys.map(f=><tr key={f.name}><td>{f.name}</td><td>{f.columns.map((name,index)=><span key={index}>{index?', ':''}<button className="dict-link" onClick={()=>useTabStore.getState().openTable({sessionId:tab.sessionId,database:tab.database,table:current.name,schema:current.schema},'structure',name)}>{name}</button></span>)}</td><td><button className="dict-link" disabled={!canAccess(f.refDatabase??tab.database)} title={canAccess(f.refDatabase??tab.database)?tr("打开引用表结构"):tr("引用数据库不在会话允许范围内")} onClick={()=>useTabStore.getState().openTable({sessionId:tab.sessionId,database:f.refDatabase??tab.database,table:f.refTable,schema:f.refSchema??current.schema},'structure',f.refColumns[0]||undefined)}>{[f.refDatabase,f.refSchema,f.refTable].filter(Boolean).join('.')}</button> ({f.refColumns.map(c=>c||tr("隐式主键")).join(', ')})</td><td>{f.onDelete}</td><td>{f.onUpdate}</td></tr>)}</tbody></ResizableSchemaTable>:(meta.rawDdl||meta.kind==='table')?(active?<DdlPanel detail={meta} engine={snapshot?.engine??'sqlite'}/>:<p className="dict-muted">{tr("激活此标签页后显示对象定义。")}</p>):<p className="dict-muted">{tr("当前适配器未提供对象定义。")}</p>}</div>
  </>}</>}{!current&&<p className="dict-muted">{tr("请选择要查看的对象")}</p>}</main></div>
  <footer className="dict-muted">{snapshot?tr("采集于 {0} · {1} {2}", new Date(snapshot.collectedAt).toLocaleString(appLanguage), snapshot.engine, snapshot.serverVersion):tr("未采集")}{tr(" · 分组与说明仅保存在本地，不修改数据库")}{dirty?tr(" · 有未保存说明"):''}</footer>
  <Dialog open={picker} onOpenChange={(_,d)=>{if(!busy)setPicker(d.open);}}><DialogSurface className="dict-picker"><DialogBody><DialogTitle>{tr("选择字典对象 · ")}{checked.length} / 300</DialogTitle><DialogContent><div className="dict-toolbar"><Input size="small" aria-label={tr("搜索字典候选对象")} placeholder={tr("搜索表 / 视图")} value={pickerSearch} onChange={(_,d)=>setPickerSearch(d.value)}/><Button size="small" disabled={busy||available.length>300} onClick={()=>setChecked(available.map(objectKey))}>{tr("选择筛选结果")}</Button><Button size="small" disabled={busy} onClick={()=>setChecked([])}>{tr("清空")}</Button></div><p className="dict-muted">{tr("小库默认采集全部对象；超过 50 个时手动选择，单次最多 300 个。")}</p>{available.length>500&&<p className="dict-muted">{tr("仅显示前 500 个候选对象，请搜索缩小范围。")}</p>}<div className="dict-picker-list">{available.slice(0,500).map(i=><Checkbox key={objectKey(i)} label={`${objectLabel(i)}${i.kind==='view'?tr(" · 视图"):''}`} checked={checked.includes(objectKey(i))} disabled={busy||!checked.includes(objectKey(i))&&checked.length>=300} onChange={(_,d)=>setChecked(v=>d.checked?[...v,objectKey(i)]:v.filter(k=>k!==objectKey(i)))}/>)}</div></DialogContent><DialogActions><Button size="small" icon={<DismissRegular/>} disabled={busy} onClick={()=>setPicker(false)}>{tr("取消")}</Button><Button size="small" appearance="primary" disabled={busy||!checked.length} onClick={()=>{setPicker(false);void load(catalog,checked);}}>{tr("采集所选对象")}</Button></DialogActions></DialogBody></DialogSurface></Dialog>
 </section>;
}
