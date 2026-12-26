import { tr } from "../../i18n";
import {useEffect,useState} from 'react';
import {Button,Field,Select,tokens} from '@fluentui/react-components';
import {api,normalizeError} from '../../ipc';
import {useSessionStore} from '../../stores/useSessionStore';
import {useTabStore,type MysqlToolTab} from '../../stores/useTabStore';
import {SqlImportPanel} from './SqlImportPanel';
import {ObjectsPanel} from './ObjectsPanel';
import {importTargetLabel,supportsSqlTool} from './sqlImportCapabilities';
export function MysqlToolsWorkspace({tab}:{tab:MysqlToolTab}){
 const sessions=useSessionStore(s=>s.sessions),statuses=useSessionStore(s=>s.statuses);const [sessionId,setSessionId]=useState(tab.sessionId),[database,setDatabase]=useState(tab.database),[databases,setDatabases]=useState<string[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const connected=!!statuses[sessionId]?.connected;
 const selected=sessions.find(s=>s.id===sessionId),supported=!!selected&&supportsSqlTool(selected.engine,tab.mode),targetLabel=importTargetLabel(selected?.engine);
 const selectTarget=(id:string,db:string)=>{setSessionId(id);setDatabase(db);setError('');useTabStore.setState(s=>({tabs:s.tabs.map(t=>t.id===tab.id&&t.kind==='mysqlTool'?{...t,sessionId:id,database:db,title:(tab.mode==='import'?tr("SQL 导入"):tr("数据库对象"))+(db?' · '+db:'')}:t)}));useSessionStore.getState().setActiveSession(id);};
 useEffect(()=>{let live=true;setDatabases([]);if(connected&&supported)void api.listDatabases(sessionId).then(d=>{if(live)setDatabases(d.map(x=>x.name));}).catch(e=>{if(live)setError(normalizeError(e).message);});return()=>{live=false;};},[sessionId,connected,supported]);
 return <div className="mysql-tools" style={{height:'100%',overflow:'auto',padding:10,boxSizing:'border-box',fontSize:12}}>
 <div style={{display:'flex',flexWrap:'wrap',gap:8,alignItems:'end',marginBottom:8}}><strong style={{alignSelf:'center',fontSize:14}}>{tab.mode==='import'?tr("导入 SQL 文件"):tr("数据库对象")}</strong><Field label={tab.mode==='import'?tr("会话"):tr("MySQL 会话")}><Select size="small" disabled={busy} value={sessionId} onChange={(_,d)=>selectTarget(d.value,'')}>{sessions.filter(s=>supportsSqlTool(s.engine,tab.mode)).map(s=><option value={s.id} key={s.id}>{s.name}{s.readOnly?tr("（只读）"):''}</option>)}</Select></Field><Field label={targetLabel}><Select size="small" disabled={busy||!connected||!supported} value={database} onChange={(_,d)=>selectTarget(sessionId,d.value)}><option value="">{tr("选择{0}", targetLabel)}</option>{databases.map(d=><option key={d}>{d}</option>)}</Select></Field>{!connected&&<Button size="small" disabled={!supported} onClick={()=>void useSessionStore.getState().connect(sessionId).catch(e=>setError(normalizeError(e).message))}>{tr("连接")}</Button>}</div>
 {error&&<div role="alert" style={{color:tokens.colorPaletteRedForeground1}}>{error}</div>}
 {!supported&&<p role="alert">{tab.mode==='import' ? tr("当前会话不支持 SQL 文件导入，请选择支持的会话。") : tr("当前会话不支持数据库对象管理，请选择支持的会话。")}</p>}
 {supported&&connected&&database&&(tab.mode==='import'?<SqlImportPanel key={sessionId+database} sessionId={sessionId} database={database} tabId={tab.id} onBusy={setBusy}/>:<ObjectsPanel key={sessionId+database} sessionId={sessionId} database={database} table={tab.table} tabId={tab.id} onBusy={setBusy}/>)}
 </div>;
}
