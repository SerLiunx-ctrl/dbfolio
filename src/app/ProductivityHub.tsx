import { tr } from "../i18n";
import {useShortcut,useShortcutLabel} from './shortcuts';
import {InfoHint} from '../common/InfoHint';
import { toggleFocusMode } from "../stores/useFocusMode";
import { useObjectNavigation } from "../stores/useObjectNavigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Input, Spinner } from "@fluentui/react-components";
import { HistoryRegular } from "@fluentui/react-icons";
import { HistoryCenter } from "../features/query/HistoryCenter";
import { useSessionStore } from "../stores/useSessionStore";
import { isGlobalWorkspaceTab, useTabStore } from "../stores/useTabStore";
import { useWorkspace } from "../stores/useWorkspace";
import { useObjectPreferences } from "../stores/useObjectPreferences";
import { loadLibrary, useLibrary } from "../stores/useLibrary";
import { api } from "../ipc";
import { openSql } from "../features/query/openSql";
import { useNotify } from "./toast";
import type { TableRef } from "../ipc/types";
interface IndexedTable { sessionId:string; database:string; table:TableRef }
interface Item { command?:boolean; id:string; label:string; detail:string; open:()=>Promise<void>|void }
export function ProductivityHub(){
  const focusKey=useShortcutLabel('focus'),reopenKey=useShortcutLabel('reopen');
  const sessions=useSessionStore(s=>s.sessions),tabs=useTabStore(s=>s.tabs),drafts=useWorkspace(s=>s.drafts),favorites=useObjectPreferences(s=>s.favorites),library=useLibrary();
  const [history,setHistory]=useState(false),[quick,setQuick]=useState(false),[text,setText]=useState(""),[selected,setSelected]=useState(0),[index,setIndex]=useState<IndexedTable[]>([]),[loading,setLoading]=useState(false),[opening,setOpening]=useState(false),[scope,setScope]=useState(""),[error,setError]=useState("");
  const notify=useNotify(),version=useRef(0);
  const cache=useRef(new Map<string,{at:number;tables:IndexedTable[];error:string}>());
  const [refreshIndex,setRefreshIndex]=useState(0);
  const connectionKey=useSessionStore(s=>JSON.stringify(Object.keys(s.statuses).filter(id=>s.statuses[id]).sort()));
  const commandMode=text.trimStart().startsWith(">");
  const searchObjects=Boolean(text.trim())&&!commandMode;
  const showHistory = useCallback(() => {
    setQuick(false);
    setHistory(true);
  }, []);
  const showQuickOpen = useCallback(() => {
    setHistory(false);
    setText("");
    setScope(useSessionStore.getState().activeSessionId ?? "");
    setQuick(true);
  }, []);
  useEffect(() => { void loadLibrary().catch(error => notify.error(error)); }, [notify]);
  useEffect(() => {
    window.addEventListener("dw:history", showHistory);
    window.addEventListener("dw:quick-open", showQuickOpen);
    return () => {
      window.removeEventListener("dw:history", showHistory);
      window.removeEventListener("dw:quick-open", showQuickOpen);
    };
  }, [showHistory, showQuickOpen]);
  useEffect(()=>{
    if(!quick||!searchObjects){setIndex([]);setLoading(false);setError("");return;}
    const key=scope+connectionKey,hit=cache.current.get(key);
    if(hit&&Date.now()-hit.at<60000){setIndex(hit.tables);setError(hit.error);setLoading(false);return;}
    const id=++version.current;setIndex([]);setLoading(true);setError("");
    void (async()=>{const found:IndexedTable[]=[],errors:string[]=[];const state=useSessionStore.getState();
      for(const session of state.sessions.filter(s=>["mysql","postgres","sqlite","dameng"].includes(s.engine)&&state.statuses[s.id]&&(!scope||scope===s.id))){
        if(id!==version.current)return;
        try{const dbs=await api.listDatabases(session.id);for(let i=0;i<dbs.length;i+=2){if(id!==version.current)return;await Promise.all(dbs.slice(i,i+2).map(async db=>{try{const tables=await api.listTables(session.id,db.name);found.push(...tables.map(table=>({sessionId:session.id,database:db.name,table})));}catch{errors.push(`${session.name}/${db.name}`);}}));}}
        catch{errors.push(session.name);}
      }
      if(id===version.current){const error=errors.length?tr("部分对象加载失败：{0}", errors.join(tr("、"))):"";if(!error){if(cache.current.size>=8)cache.current.clear();cache.current.set(key,{at:Date.now(),tables:found,error});}setIndex(found);setError(error);setLoading(false);}
    })();return()=>{version.current++;};
  },[quick,scope,searchObjects,connectionKey,refreshIndex]);
  const activate=async(sessionId:string,action:()=>void)=>{const state=useSessionStore.getState();if(!state.statuses[sessionId])await state.connect(sessionId);state.setActiveSession(sessionId);action();window.dispatchEvent(new Event("dw:show-workspace"));};
  const items=useMemo(()=>{
    const commands:Item[]=[
      ["database-design",tr("AI 数据库设计"),tr("设计库表、保存方案与预览 SQL")],
      ["generation",tr("数据生成"),tr("批量模板、规则生成与 AI 协助")],
      ["settings",tr("打开首选项"),tr("外观、密度、缩放与快捷键")],
      ["layouts",tr("工作区布局"),tr("保存当前布局、切换布局预设")],
      ["focus",tr("切换专注模式"),tr("临时隐藏面板 · {0}", focusKey)],
      ["reopen-tab",tr("重新打开关闭的页签"),tr("恢复最近关闭的页签 · {0}", reopenKey)],
      ["tasks",tr("打开任务中心"),tr("进度、失败详情与来源页签")],
      ["history",tr("打开历史中心"),tr("查询历史与收藏")],
      ["about",tr("关于 DBFolio"),tr("应用版本与项目信息")],
    ].map(([id,label,detail])=>({id:"command:"+id,label,detail:tr("应用命令 · ")+detail,command:true,open:()=>{requestAnimationFrame(()=>{if(id==="focus")toggleFocusMode();else window.dispatchEvent(new Event("dw:"+id));});}}));
    if(commandMode){const terms=text.trimStart().slice(1).toLowerCase().trim().split(/\s+/).filter(Boolean);return commands.filter(i=>terms.every(t=>(i.label+" "+i.detail).toLowerCase().includes(t)));}
    const result:Item[]=[];const name=(id:string)=>sessions.find(s=>s.id===id)?.name??tr("已删除连接");
    tabs.forEach(t => {
      const global = isGlobalWorkspaceTab(t);
      result.push({
        id: `tab:${t.id}`, label: t.title,
        detail: global ? tr("全局工具页签") : tr("已打开页签 · {0} / {1}", name(t.sessionId), t.database),
        open: () => global
          ? (useTabStore.getState().setActive(t.id), void window.dispatchEvent(new Event("dw:show-workspace")))
          : activate(t.sessionId, () => useTabStore.getState().setActive(t.id)),
      });
    });
    const files=new Map(library.files.map(f=>[f.path,f]));Object.values(drafts).forEach(d=>{if(d.filePath)files.set(d.filePath,{path:d.filePath,sessionId:d.sessionId,database:d.database});});
    files.forEach(f=>result.push({id:`file:${f.path}`,label:f.path.split(/[\\/]/).pop()!,detail:tr("SQL 文件 · {0}", f.path),open:async()=>{const existing=tabs.find(t=>drafts[t.id]?.filePath===f.path);if(existing)return activate(existing.sessionId,()=>useTabStore.getState().setActive(existing.id));const sql=await api.sqlFileRead(f.path);if(sql===null)throw Error(tr("SQL 文件已移动或删除"));await openSql(f.sessionId,f.database,sql,f.path);}}));
    library.history.forEach(e=>result.push({id:`sql:${e.id}`,label:e.sql.replace(/\s+/g," ").slice(0,150),detail:tr("收藏 SQL · {0} / {1}", name(e.sessionId), e.database),open:()=>openSql(e.sessionId,e.database??"",e.sql)}));
    favorites.filter(f=>f.kind==="redis").forEach(f=>result.push({id:"redis:"+JSON.stringify(f),label:f.name,detail:tr("收藏 Redis 键 · ")+name(f.sessionId)+" / "+f.database,open:()=>activate(f.sessionId,()=>{useTabStore.getState().openRedis(f.sessionId,f.database,name(f.sessionId)+" · "+f.database);useObjectNavigation.setState({request:{tabId:useTabStore.getState().activeId!,key:f.name}});})}));
    favorites.filter(f=>f.kind==="mongo").forEach(f=>result.push({id:`fav:${JSON.stringify(f)}`,label:f.name,detail:tr("收藏集合 · {0} / {1}", name(f.sessionId), f.database),open:()=>activate(f.sessionId,()=>useTabStore.getState().openMongo(f.sessionId,f.database,f.name))}));
    favorites.filter(f=>f.kind==="table").forEach(f=>result.push({id:`fav:${JSON.stringify(f)}`,label:f.name,detail:tr("收藏对象 · {0} / {1} / {2}", name(f.sessionId), f.database, f.schema??""),open:()=>activate(f.sessionId,()=>useTabStore.getState().openTable({...f,table:f.name}))}));
    index.forEach(t=>result.push({id:`object:${t.sessionId}/${t.database}/${t.table.schema}/${t.table.name}`,label:t.table.name,detail:`${t.table.kind} · ${name(t.sessionId)} / ${t.database} / ${t.table.schema??""} · ${t.table.comment??""}`,open:()=>activate(t.sessionId,()=>useTabStore.getState().openTable({sessionId:t.sessionId,database:t.database,schema:t.table.schema,table:t.table.name}))}));
    result.push(...commands);
    const terms=text.toLowerCase().split(/\s+/).filter(Boolean);return result.filter(i=>terms.every(term=>(i.label+" "+i.detail).toLowerCase().includes(term))).slice(0,100);
  },[sessions,tabs,drafts,favorites,library,index,text,commandMode,focusKey,reopenKey]);
  useEffect(()=>setSelected(0),[text,scope,items.length]);
  useEffect(()=>{if(quick)document.getElementById("dw-quick-option-"+selected)?.scrollIntoView({block:"nearest"});},[quick,selected]);
  const choose=async(item:Item)=>{if(opening)return;setOpening(true);try{if(item.command)setQuick(false);await item.open();setQuick(false);}catch(e){notify.error(e,tr("打开失败"));}finally{setOpening(false);}};
  useShortcut("quickOpen", showQuickOpen);
  return <>
    <Button size="small" appearance="subtle" icon={<HistoryRegular />}
      aria-label={tr("历史中心")} title={tr("历史中心")} onClick={showHistory}>
      <span className="dw-status-action-label">{tr("历史中心")}</span>
    </Button>
    <HistoryCenter open={history} onClose={()=>setHistory(false)}/>
    <Dialog open={quick} onOpenChange={(_,d)=>{if(!d.open&&!opening)setQuick(false);}}><DialogSurface style={{maxWidth:850,width:"92vw"}}><DialogBody><DialogTitle>{tr("快速打开")}</DialogTitle><DialogContent>
      <Input aria-label={tr("搜索快速打开项目")} aria-controls="dw-quick-results" aria-activedescendant={items[selected]?"dw-quick-option-"+selected:undefined} autoFocus style={{width:"100%"}} placeholder={tr("搜索表、收藏、文件、页签；输入 > 搜索应用命令")} value={text} onChange={(_,d)=>setText(d.value)} onKeyDown={e=>{if(e.key==="ArrowDown"){e.preventDefault();setSelected(n=>Math.min(items.length-1,n+1));}if(e.key==="ArrowUp"){e.preventDefault();setSelected(n=>Math.max(0,n-1));}if(e.key==="Enter"&&items[selected]){e.preventDefault();void choose(items[selected]);}}}/>
      {!commandMode && <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, maxWidth: "100%" }}>
          <span style={{ flexShrink: 0 }}>{tr("对象加载范围")}</span>
          <select className="dw-native-select" style={{ minWidth: 0, textOverflow: "ellipsis" }} value={scope} onChange={e=>setScope(e.target.value)}>
            <option value="">{tr("全部已连接会话")}</option>
            {sessions.filter(s=>["mysql","postgres","sqlite","dameng"].includes(s.engine)).map(s=><option value={s.id} key={s.id}>{s.name}</option>)}
          </select>
        </label>
        {searchObjects && <Button size="small" disabled={loading} onClick={()=>{cache.current.clear();setRefreshIndex(n=>n+1);}}>{tr("刷新对象索引")}</Button>}
        {!text.trim() && <InfoHint label={tr("搜索范围说明")}>{tr("输入关键词后加载数据库对象；页签、收藏与文件立即可用。输入 > 切换到应用命令。")}</InfoHint>}
      </div>}
      {loading&&<Spinner size="tiny" label={tr("加载表和视图；本地页签、收藏与文件可先打开")}/>}{error&&<p role="alert">{error}</p>}
      <div id="dw-quick-results" role="listbox" aria-label={tr("快速打开结果")} style={{maxHeight:"50vh",overflowY:"auto",marginTop:10}}>{items.map((item,i)=><Button id={"dw-quick-option-"+i} role="option" aria-selected={i===selected} key={item.id} appearance={i===selected?"secondary":"subtle"} style={{display:"flex",width:"100%",justifyContent:"start",textAlign:"left",marginBottom:4}} disabled={opening} onClick={()=>void choose(item)}><span style={{minWidth:0,overflowWrap:"anywhere"}}><strong>{item.label}</strong><small style={{display:"block"}}>{item.detail}</small></span></Button>)}</div>
      <div role="status">{!loading && !error && !items.length && tr("没有匹配的项目，请更换或清空关键词。")}</div>
      <InfoHint label={tr("快捷打开说明")}>{tr("↑↓ 选择，Enter 打开，Esc 关闭。显示前 100 项；对象索引缓存 60 秒，可手动刷新。SQL 文件覆盖曾打开/保存的文件；打开不会执行 SQL。")}</InfoHint>
    </DialogContent><DialogActions><Button disabled={opening} onClick={()=>setQuick(false)}>{tr("关闭")}</Button></DialogActions></DialogBody></DialogSurface></Dialog>
  </>;
}
