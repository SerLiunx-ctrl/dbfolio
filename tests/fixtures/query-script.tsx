import {createRoot} from 'react-dom/client';
import {FluentProvider,webLightTheme} from '@fluentui/react-components';
import {QueryWorkspace} from '../../src/features/query/QueryWorkspace';
import {useSessionStore} from '../../src/stores/useSessionStore';
import {useWorkspace} from '../../src/stores/useWorkspace';
import {useTabStore} from '../../src/stores/useTabStore';
import {useSettingsStore} from '../../src/stores/useSettingsStore';
import {connectionBridge} from '../../src/ipc/connectionBridge';
import {monaco} from '../../src/monaco';
import '../../src/styles.css';
const w=window as any;
w.monaco=monaco;w.calls=[];
const script="SET @ddl = 'ALTER TABLE t ADD n INT';\nPREPARE stmt FROM @ddl;\nEXECUTE stmt;\nDEALLOCATE PREPARE stmt;\nSELECT * FROM t;";
w.__TAURI_INTERNALS__={transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(command:string,args:any)=>{
 w.calls.push({command,args});
 if(command==='settings_get')return null;if(command==='settings_set'||command.startsWith('task_'))return;
 if(command==='meta_databases')return [{name:'test_db'}];
 if(command==='meta_tables')return w.explainFixture ? ['posts','tags','unused'].map(name=>({name,kind:'table'})) : [];
 if(command==='meta_table_detail'&&w.explainFixture){
  if(w.metadataFailure===args.table)throw Error('无法读取字段');
  return {name:args.table,kind:'table',comment:'完整表备注',primaryKey:['id'],indexes:[{name:'PRIMARY',primary:true,unique:true,columns:[{name:'id'}]}],foreignKeys:[],rawDdl:'DO NOT SEND RAW DDL',columns:[
   {name:'id',ordinal:1,rawType:'BIGINT',canonical:{kind:'int',bits:64,signed:true},nullable:false,comment:'主键',autoIncrement:true,unsigned:false},
   {name:'title',ordinal:2,rawType:'VARCHAR(64)',canonical:{kind:'text'},defaultValue:'未命名',nullable:false,comment:'完整字段备注',autoIncrement:false,unsigned:false},
  ]};
 }
 if(command==='query_validate_sql'&&w.explainFixture)return;
 if(command==='ai_providers'&&w.explainFixture)return [{id:'p',name:'模拟模型服务',model:'query-explain',isDefault:true}];
 if(command==='query_ai'&&w.explainFixture){
  args.onEvent.onmessage({kind:'finished'});
  return {candidate:{sql:'',explanation:'查询每篇文章的标题和标签。',assumptions:['标签与文章多对多关系需要确认'],questions:[]},validationError:null,usage:{inputTokens:50,outputTokens:10}};
 }
 if(command==='query_execute'){
  if(w.preflightFail)throw {code:'E_INVALID_INPUT',message:'脚本第 1 行预检失败：模拟失败；整段未执行'};
  if(w.fail)throw {code:'E_SQL_EXEC',message:'脚本第 3 条（第 3 行）失败：模拟失败。此前 2 条已处理，后续未执行；已完成写入或 DDL 不会自动回滚，请核对后再操作'};
  if(w.onlyAffected)return {columns:[],rows:[],affected:3};
  if(w.notices)return {columns:[],rows:[],affected:0,notices:['已跳过 disql 客户端显示指令 SET ECHO OFF','DM8_IMPORT_OK_AGENT']};
  return {columns:[{name:'n',rawType:'INT'}],rows:[[['int',1]],[['int',2]]],affected:0,...(args.sql.includes('PREPARE')?{scriptStatements:5}:{})};
 }
 if(command==='query_fetch_page'){
  if(w.pageFail)throw Error(args.limit===50?'模拟调整每页条数失败':'模拟读取结果页失败');
  return {
   columns:[{name:'n',rawType:'INT'}],
   rows:Array.from({length:args.limit},(_,i)=>[['int',args.offset+i+1]]),
   affected:0,
  };
 }
 throw Error(command);
}};
connectionBridge.isOffline=()=>false;
useSettingsStore.setState({queryPageSize:2});
const engine=new URLSearchParams(location.search).get('engine')==='dameng'?'dameng':'mysql';
useSessionStore.setState({sessions:[{id:'s',name:'受限会话',engine,allowedDatabases:['test_db'],readOnly:false}] as any,statuses:{s:{connected:true,serverVersion:'8.4'}} as any,activeSessionId:'s'});
useTabStore.setState({tabs:[{id:'q',kind:'query',sessionId:'s',database:'test_db',title:'查询'}],activeId:'q'});
useWorkspace.setState({drafts:{q:{sql:script,database:'test_db',sessionId:'s',updatedAt:''}}});
createRoot(document.getElementById('root')!).render(<FluentProvider theme={webLightTheme}><div style={{height:'100vh',display:'flex',flexDirection:'column'}}><QueryWorkspace active tab={{id:'q',kind:'query',sessionId:'s',database:'test_db',title:'查询'}}/></div></FluentProvider>);
