import { tr } from "../../i18n";
import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {open,save} from '@tauri-apps/plugin-dialog';
import {Button,Checkbox,Dialog,DialogActions,DialogBody,DialogContent,DialogSurface,DialogTitle,Field,Select,Spinner,tokens} from '@fluentui/react-components';
import type {SessionRecord,HistoryEntry} from '../../ipc/types';
import type {FilterPreset} from '../../stores/useLibrary';
import type {AnalysisPlan} from '../analysis/model';
import type {BusinessRelation} from '../relations/model';
import type {Environment,FavoriteObject} from '../../stores/useObjectPreferences';
import {useSessionStore} from '../../stores/useSessionStore';
import {useTabStore} from '../../stores/useTabStore';
import {useEditGuard} from '../../stores/useEditGuard';
import {useTaskStore,isTaskActive,errorText} from '../../stores/useTaskStore';
import {flushWorkspace} from '../../stores/useWorkspace';
import {api} from '../../ipc';
import {expandFolderKeys,folderIncludes,folderLabel} from '../sessions/sessionFolders';
import './config-transfer.css';

interface Bundle {
  format:string;version:number;appVersion:string;exportedAt:string;
  sessions:SessionRecord[];folders:string[];preferences:Record<string,string>;
  favorites:HistoryEntry[];filters:FilterPreset[];analyses:AnalysisPlan[];relations:BusinessRelation[];
  environments:Record<string,Environment>;objectFavorites:FavoriteObject[];
}
interface Preview {
  fingerprint:string;sessions:{name:string;engine:string;action:string;targetName:string}[];
  added:Record<string,number>;skipped:Record<string,number>;preferences:number;folders:number;warnings:string[];
}
const categories=[['preferences',tr("首选项")],['favorites',tr("收藏 SQL")],['filters',tr("筛选方案")],['analyses',tr("分析方案")],['relations',tr("业务关联")]] as const;
type Category=typeof categories[number][0];
type Choices=Record<Category,boolean>;
const initialChoices:Choices={preferences:true,favorites:true,filters:true,analyses:true,relations:true};
type Mode='copy'|'merge'|'skip';
const fileFilters=[{name:tr("DBFolio 配置"),extensions:['json']}];

function includedFolderKeys(sessions:readonly SessionRecord[],folders:readonly string[]):string[] {
  return expandFolderKeys([...folders,...sessions.flatMap(session=>session.groupName?[session.groupName]:[])]);
}

function selectBundle(bundle:Bundle,ids:string[],folders:string[],choices:Choices):Bundle {
  const selected=new Set(ids),sessions=bundle.sessions.filter(s=>selected.has(s.id));
  return {...bundle,sessions,folders:includedFolderKeys(sessions,folders),
    preferences:choices.preferences?bundle.preferences:{},
    favorites:choices.favorites?bundle.favorites.filter(v=>selected.has(v.sessionId)):[],
    filters:choices.filters?bundle.filters.filter(v=>selected.has(JSON.parse(v.scope)[0])):[],
    analyses:choices.analyses?bundle.analyses.filter(v=>selected.has(v.sessionId)):[],
    relations:choices.relations?bundle.relations.filter(v=>selected.has(v.source.sessionId)):[],
    environments:Object.fromEntries(Object.entries(bundle.environments).filter(([id])=>selected.has(id))),
    objectFavorites:bundle.objectFavorites.filter(v=>selected.has(v.sessionId)),
  };
}
function importBlocked():boolean {
  return useTabStore.getState().tabs.length>0 || Object.keys(useEditGuard.getState().entries).length>0 ||
    useTaskStore.getState().tasks.some(isTaskActive) || Object.values(useSessionStore.getState().statuses).some(s=>s.connected) ||
    Object.values(useSessionStore.getState().phases).some(s=>s.state==='connecting');
}

export function ConfigTransferSettings(){
  const [tab,setTab]=useState<'export'|'import'>('export');
  const [sessions,setSessions]=useState<SessionRecord[]>([]),[folders,setFolders]=useState<string[]>([]);
  const [ids,setIds]=useState<string[]>([]),[selectedFolders,setSelectedFolders]=useState<string[]>([]);
  const [choices,setChoices]=useState<Choices>(initialChoices),[mode,setMode]=useState<Mode>('copy');
  const [bundle,setBundle]=useState<Bundle|null>(null),[preview,setPreview]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[applying,setApplying]=useState(false);
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[file,setFile]=useState('');
  const lock=useRef(false);
  const tabs=useTabStore(s=>s.tabs),statuses=useSessionStore(s=>s.statuses),phases=useSessionStore(s=>s.phases);
  const tasks=useTaskStore(s=>s.tasks),edits=useEditGuard(s=>s.entries);
  const blocked=tabs.length>0||Object.keys(edits).length>0||tasks.some(isTaskActive)||Object.values(statuses).some(s=>s.connected)||Object.values(phases).some(s=>s.state==='connecting');
  const run=async(action:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');setMessage('');try{await action();}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}};
  const refresh=async()=>{
    const [items,raw]=await Promise.all([api.listSessions(),api.settingsGet('session_folders')]);
    const stored:unknown=raw?JSON.parse(raw):[];
    const groups=includedFolderKeys(items,Array.isArray(stored)?stored.filter((key):key is string=>typeof key==='string'):[]);
    setSessions(items);
    setFolders(groups);
    setIds(items.map(session=>session.id));
    setSelectedFolders(groups);
    setPreview(null);
  };
  useEffect(()=>{void run(refresh);},[]);
  const sourceSessions=tab==='export'?sessions:bundle?.sessions??[];
  const importFolders=bundle?includedFolderKeys(bundle.sessions,bundle.folders):[];
  const sourceFolders=tab==='export'?folders:importFolders;
  const groupNames=sourceSessions.some(session=>!session.groupName)?[...sourceFolders,'']:sourceFolders;
  const selectedIds=new Set(ids);
  const selectedKeys=new Set(selectedFolders);
  const invalidate=()=>{setPreview(null);setError('');setMessage('');};
  const groupScope=(name:string)=>({
    keys:name?sourceFolders.filter(key=>folderIncludes(name,key)):[],
    members:sourceSessions.filter(session=>
      name?Boolean(session.groupName && folderIncludes(name,session.groupName)):!session.groupName),
  });
  const selectGroup=(name:string,checked:boolean)=>{
    invalidate();
    const {keys,members}=groupScope(name);
    const memberIds=new Set(members.map(session=>session.id));
    setIds(previous=>checked?[...new Set([...previous,...memberIds])]:previous.filter(id=>!memberIds.has(id)));
    if (name) {
      const subtree=new Set(keys);
      setSelectedFolders(previous=>checked?[...new Set([...previous,...subtree])]:previous.filter(key=>!subtree.has(key)));
    }
  };
  const changeTab=(next:'export'|'import')=>{
    setTab(next);
    invalidate();
    setChoices(initialChoices);
    setIds(next==='export'?sessions.map(session=>session.id):bundle?.sessions.map(session=>session.id)??[]);
    setSelectedFolders(next==='export'?folders:importFolders);
  };
  const read=async()=>{
    const path=await open({multiple:false,filters:fileFilters});
    if(typeof path!=='string')return;
    setBundle(null);
    setPreview(null);
    setIds([]);
    setFile('');
    const data=await invoke<Bundle>('config_read',{path});
    setBundle(data);
    setFile(path);
    setIds(data.sessions.map(session=>session.id));
    setSelectedFolders(includedFolderKeys(data.sessions,data.folders));
    setChoices(initialChoices);
  };
  const chosen=()=>selectBundle(bundle!,ids,selectedFolders,choices);
  const options=()=>({mode,preferences:choices.preferences});
  const apply=async()=>{
    if(!bundle||!preview)return;
    if(importBlocked())throw Error(tr("请先关闭工作标签页、结束任务并断开所有会话，再导入配置。"));
    setApplying(true);
    try {await flushWorkspace();await invoke('config_import',{bundle:chosen(),options:options(),fingerprint:preview.fingerprint});window.location.reload();}
    catch(e){setConfirm(false);setApplying(false);setPreview(null);throw e;}
  };
  return <section className="config-transfer" aria-label={tr("配置迁移")}>
    <div className="config-transfer-toolbar"><Button size="small" appearance={tab==='export'?'primary':'secondary'} disabled={busy} onClick={()=>changeTab('export')}>{tr("导出配置")}</Button><Button size="small" appearance={tab==='import'?'primary':'secondary'} disabled={busy} onClick={()=>changeTab('import')}>{tr("导入配置")}</Button>{busy&&<Spinner size="tiny"/>}</div>
    <p className="config-transfer-note">{tr("迁移会话及相关方案，不包含数据库数据、查询历史、工作草稿和 AI 密钥。密码与 SSH 口令不会导出，证书和 SQLite 文件仅保留路径。")}</p>
    {error&&<div role="alert" style={{color:tokens.colorPaletteRedForeground1}}>{error}</div>}
    {message&&<div role="status">{message}</div>}
    {tab==='import'&&<div className="config-transfer-toolbar"><Button size="small" disabled={busy} onClick={()=>void run(read)}>{tr("选择配置文件…")}</Button><span className="config-transfer-path">{file||tr("请选择 DBFolio 导出的 JSON 文件")}</span></div>}
    {tab==='import'&&bundle&&<div className="config-transfer-note">{tr("来源版本 ")}{bundle.appVersion}{tr(" · 导出时间 ")}{bundle.exportedAt}{tr(" · 格式版本 ")}{bundle.version}</div>}
    {(tab==='export'||bundle)&&<>
      <div className="config-transfer-toolbar"><strong>{tr("会话与分组 · 已选 ")}{ids.length} / {sourceSessions.length}</strong><Button size="small" disabled={busy} onClick={()=>{invalidate();setIds(sourceSessions.map(s=>s.id));setSelectedFolders(sourceFolders);}}>{tr("全选")}</Button><Button size="small" disabled={busy} onClick={()=>{invalidate();setIds([]);setSelectedFolders([]);}}>{tr("全不选")}</Button>{tab==='export'&&<Button size="small" disabled={busy} onClick={()=>void run(refresh)}>{tr("刷新")}</Button>}</div>
      <div className="config-transfer-sessions">
        {!groupNames.length&&<div className="config-transfer-note">{tr("暂无会话，仍可迁移首选项。")}</div>}
        {groupNames.map(group=>{
          const {keys,members}=groupScope(group);
          const selectedCount=keys.filter(key=>selectedKeys.has(key)).length+members.filter(session=>selectedIds.has(session.id)).length;
          const checked=selectedCount===keys.length+members.length?true:selectedCount>0?'mixed':false;
          const directMembers=members.filter(session=>(session.groupName??'')===group);
          return <div key={group}>
            <div className="config-transfer-group"><Checkbox size="medium" disabled={busy} label={`${group?folderLabel(group):tr("未分组")} · ${members.length}`} checked={checked} onChange={(_,d)=>selectGroup(group,d.checked===true)}/></div>
          {directMembers.map(s=><div className="config-transfer-session" key={s.id}><Checkbox disabled={busy} label={s.name} checked={selectedIds.has(s.id)} onChange={(_,d)=>{invalidate();setIds(previous=>d.checked?[...previous,s.id]:previous.filter(id=>id!==s.id));}}/><span>{s.engine}</span><span className="config-transfer-path" title={s.filePath??s.host??''}>{s.filePath??s.host}</span><span>{s.readOnly?tr("只读"):tr("读写")}{s.allowedDatabases?tr(" · 限定数据库"):''}</span></div>)}
        </div>;})}
      </div>
      <div className="config-transfer-toolbar">{categories.map(([key,label])=><Checkbox key={key} label={label} disabled={busy} checked={choices[key]} onChange={(_,d)=>{invalidate();setChoices(previous=>({...previous,[key]:d.checked===true}));}}/>)}</div>
      <p className="config-transfer-note">{tr("关联方案仅包含所选会话。SQL、筛选值和分析参数按原文保存，分享前请检查业务敏感内容。会话环境标记和对象收藏随会话迁移。")}</p>
      {tab==='export'?<div><Button size="small" appearance="primary" disabled={busy} onClick={()=>void run(async()=>{const path=await save({defaultPath:`DBFolio-config-${new Date().toISOString().slice(0,10)}.json`,filters:fileFilters});if(!path)return;await invoke('config_export',{path,options:{sessionIds:ids,folders:includedFolderKeys(sessions.filter(session=>selectedIds.has(session.id)),selectedFolders),...choices}});setMessage(tr("配置已导出：{0}", path));})}>{tr("导出所选配置…")}</Button></div>:<>
        <div className="config-transfer-toolbar" style={{alignItems:'end'}}><Field label={tr("重复处理")}><Select size="small" disabled={busy} value={mode} onChange={e=>{invalidate();setMode(e.target.value as Mode);}}><option value="copy">{tr("新建副本（自动重命名）")}</option><option value="merge">{tr("合并（保留本机已有项）")}</option><option value="skip">{tr("跳过重复会话及其方案")}</option></Select></Field><Button size="small" disabled={busy} onClick={()=>void run(async()=>{setPreview(null);setPreview(await invoke<Preview>('config_preview',{bundle:chosen(),options:options()}));})}>{tr("预览导入")}</Button></div>
        <p className="config-transfer-note">{tr("重复会话按原 ID 或同分组、同引擎、同名判断。合并要求连接目标一致；不会覆盖本机密码、只读限制和数据库范围。勾选首选项会覆盖对应本机设置。")}</p>
        {preview&&<>
          <div className="config-transfer-preview"><table><thead><tr><th>{tr("会话")}</th><th>{tr("引擎")}</th><th>{tr("处理")}</th><th>{tr("导入后名称")}</th></tr></thead><tbody>{preview.sessions.map((s,i)=><tr key={i}><td>{s.name}</td><td>{s.engine}</td><td>{s.action}</td><td>{s.targetName}</td></tr>)}</tbody></table></div>
          <div className="config-transfer-toolbar">{Object.entries(preview.added).map(([name,count])=><span key={name}>{name}{tr("：新增 ")}{count}{tr(" / 跳过 ")}{preview.skipped[name]??0}</span>)}<span>{tr("新增分组 ")}{preview.folders}</span><span>{tr("首选项 ")}{preview.preferences}</span></div>
          {preview.warnings.map(w=><div className="config-transfer-note" key={w}>{w}</div>)}
          {blocked&&<div role="status">{tr("导入前请关闭工作标签页、结束任务并断开所有会话，避免刷新界面影响当前工作。")}</div>}
          <div><Button size="small" appearance="primary" disabled={busy||blocked} onClick={()=>setConfirm(true)}>{tr("确认导入…")}</Button></div>
        </>}
      </>}
    </>}
    <Dialog open={confirm} onOpenChange={(_,d)=>{if(!busy)setConfirm(d.open);}}><DialogSurface><DialogBody><DialogTitle>{applying?tr("正在导入配置"):tr("导入所选配置？")}</DialogTitle><DialogContent>{applying?<Spinner label={tr("正在保存配置，请稍候")}/>:tr("将按预览结果保存配置，成功后自动刷新界面。导入不会连接数据库或执行 SQL。")}</DialogContent><DialogActions><Button size="small" disabled={busy} onClick={()=>setConfirm(false)}>{tr("取消")}</Button><Button size="small" appearance="primary" disabled={busy||blocked} onClick={()=>void run(apply)}>{tr("导入并刷新界面")}</Button></DialogActions></DialogBody></DialogSurface></Dialog>
  </section>;
}
