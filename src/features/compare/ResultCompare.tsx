import { tr } from "../../i18n";
import {useMemo,useState} from 'react';
import {create} from 'zustand';
import {Button,Checkbox,Dialog,DialogSurface,DialogBody,DialogTitle,DialogContent,DialogActions,Select,Menu,MenuTrigger,MenuPopover,MenuList,MenuItem,tokens} from '@fluentui/react-components';
import {DataBarVerticalRegular,DeleteRegular,InfoRegular,SaveRegular} from '@fluentui/react-icons';
import {formatDbValue,type QueryOutcome} from '../../ipc/types';
import {useNotify} from '../../app/toast';
import {compareResults,snapshotResult,type ResultSnapshot} from './model';
export const useResultBaseline=create<{baseline:ResultSnapshot|null}>(()=>({baseline:null}));
export function ResultCompareActions({result,source,scope,disabled}:{result:QueryOutcome|null;source:string;scope:string;disabled?:boolean}){
  const baseline=useResultBaseline(s=>s.baseline),[current,setCurrent]=useState<ResultSnapshot|null>(null),[help,setHelp]=useState(false),notify=useNotify();
  const unavailable=disabled||!result?.columns.length;
  return <><Menu><MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle"
    title={tr("暂存当前页，再与其他结果比较新增、删除和修改；不会修改数据库")}>{tr("结果对比")}{baseline?tr(" · 已有基准"):''}</Button></MenuTrigger>
    <MenuPopover><MenuList>
      <MenuItem icon={<SaveRegular />} disabled={unavailable} onClick={()=>{try{if(result){useResultBaseline.setState({baseline:snapshotResult(result,source,scope)});notify.success(tr("已保存对比基准"),tr("仅保存当前已加载页；可在其他结果中打开“结果对比”继续比较"));}}catch(e){notify.error(e);}}}>{baseline?tr("将当前页替换为基准"):tr("将当前页保存为基准")}</MenuItem>
      <MenuItem icon={<DataBarVerticalRegular />} disabled={unavailable||!baseline} title={baseline?baseline.source+' · '+baseline.scope:tr("请先保存一份对比基准")} onClick={()=>{try{if(result)setCurrent(snapshotResult(result,source,scope));}catch(e){notify.error(e);}}}>{tr("与基准对比")}</MenuItem>
      <MenuItem icon={<DeleteRegular />} disabled={!baseline} onClick={()=>{useResultBaseline.setState({baseline:null});notify.success(tr("已清除对比基准"));}}>{tr("清除对比基准")}</MenuItem>
      <MenuItem icon={<InfoRegular />} onClick={()=>setHelp(true)}>{tr("对比说明")}</MenuItem>
    </MenuList></MenuPopover></Menu>
    {help&&<Dialog open onOpenChange={(_,d)=>{if(!d.open)setHelp(false);}}><DialogSurface style={{width:480,maxWidth:'94vw'}}><DialogBody><DialogTitle>{tr("结果对比说明")}</DialogTitle><DialogContent>
      <ol style={{paddingLeft:20,lineHeight:1.7}}><li>{tr("将当前已加载页保存为基准。")}</li><li>{tr("刷新数据，或打开其他查询/数据库的结果，再选择“与基准对比”。")}</li><li>{tr("选择双方共有且唯一的字段作为对比键，查看新增、删除和修改。")}</li></ol>
      <p>{tr("只比较两份已加载快照，不代表整张表；双方需有相同字段名。不会修改数据库，退出程序后基准清除。")}</p>
      {baseline&&<p>{tr("当前基准：")}{baseline.source} · {baseline.scope} · {baseline.capturedAt}</p>}
    </DialogContent><DialogActions><Button appearance="primary" onClick={()=>setHelp(false)}>{tr("知道了")}</Button></DialogActions></DialogBody></DialogSurface></Dialog>}
    {current&&baseline&&<ResultCompareDialog baseline={baseline} current={current} onClose={()=>setCurrent(null)}/>}</>;
}

export function ResultCompareDialog({baseline,current,onClose}:{baseline:ResultSnapshot;current:ResultSnapshot;onClose:()=>void}){
  const [keys,setKeys]=useState<string[]>([]),[filter,setFilter]=useState('all'),[page,setPage]=useState(0);
  const comparison=useMemo(()=>{try{return {data:compareResults(baseline.result,current.result,keys),error:''};}catch(e){return {data:null,error:(e as Error).message};}},[baseline,current,keys]);
  const rows=comparison.data?.differences.filter(d=>filter==='all'||d.kind===filter)??[];
  const labels={added:tr("新增"),removed:tr("删除"),changed:tr("修改")};
  return <Dialog open onOpenChange={(_,d)=>{if(!d.open)onClose();}}><DialogSurface style={{width:'min(1100px,94vw)',maxWidth:'94vw'}}><DialogBody><DialogTitle>{tr("查询结果对比")}</DialogTitle><DialogContent>
    <div style={{fontSize:12,display:'grid',gap:4}}><span>{tr("基准：")}{baseline.source} · {baseline.scope} · {baseline.capturedAt}</span><span>{tr("当前：")}{current.source} · {current.scope} · {current.capturedAt}</span><strong>{tr("仅比较这两份已加载快照，不代表整张表或完整查询结果。")}</strong></div>
    <fieldset style={{margin:'10px 0',border:`1px solid ${tokens.colorNeutralStroke2}`}}><legend>{tr("对比键（可多选）")}</legend>{baseline.result.columns.filter(c=>current.result.columns.some(v=>v.name===c.name)).map((c,i)=><Checkbox key={i} label={c.name} checked={keys.includes(c.name)} onChange={(_,d)=>{setKeys(v=>d.checked?[...v,c.name]:v.filter(k=>k!==c.name));setPage(0);}}/>)}</fieldset>
    {comparison.error&&<p role="status">{comparison.error}</p>}
    {comparison.data&&<><div style={{display:'flex',gap:12,alignItems:'center'}}><span>{tr("新增 ")}{comparison.data.differences.filter(r=>r.kind==='added').length}{tr(" · 删除 ")}{comparison.data.differences.filter(r=>r.kind==='removed').length}{tr(" · 修改 ")}{comparison.data.differences.filter(r=>r.kind==='changed').length}{tr(" · 相同 ")}{comparison.data.equal}</span><Select aria-label={tr("差异类型")} value={filter} onChange={(_,d)=>{setFilter(d.value);setPage(0);}}><option value="all">{tr("全部差异")}</option>{Object.entries(labels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</Select></div>
      <div style={{maxHeight:'50vh',overflow:'auto',marginTop:8}}><table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}><thead><tr>{[tr("变化"),tr("对比键"),tr("字段"),tr("基准值"),tr("当前值")].map(n=><th key={n} style={{textAlign:'left',padding:6}}>{n}</th>)}</tr></thead><tbody>{rows.slice(page*50,page*50+50).flatMap((r,index)=>r.fields.map(field=>{const i=comparison.data!.names.indexOf(field);return <tr key={index+':'+field} style={{background:r.kind==='added'?tokens.colorPaletteGreenBackground1:r.kind==='removed'?tokens.colorPaletteRedBackground1:tokens.colorPaletteYellowBackground1}}><td style={{padding:6}}>{labels[r.kind]}</td><td>{r.key}</td><td>{field}</td><td style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxWidth:300}}>{r.before?formatDbValue(r.before[i]):tr("（无此行）")}</td><td style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxWidth:300}}>{r.after?formatDbValue(r.after[i]):tr("（无此行）")}</td></tr>;}))}</tbody></table>{!rows.length&&<p>{tr("没有差异。")}</p>}</div>
      <div style={{display:'flex',gap:8,marginTop:8}}><Button size="small" disabled={!page} onClick={()=>setPage(v=>v-1)}>{tr("上一页")}</Button><span>{tr("第 ")}{page+1}{tr(" 页 · 每页最多 50 条差异记录")}</span><Button size="small" disabled={(page+1)*50>=rows.length} onClick={()=>setPage(v=>v+1)}>{tr("下一页")}</Button></div></>}
  </DialogContent><DialogActions><Button onClick={()=>{useResultBaseline.setState({baseline:null});onClose();}}>{tr("清除基准")}</Button><Button appearance="primary" onClick={onClose}>{tr("关闭")}</Button></DialogActions></DialogBody></DialogSurface></Dialog>;
}
