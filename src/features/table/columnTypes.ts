import { tr } from "../../i18n";
import type { DataTypeCatalog, DataTypeOption, Engine } from "../../ipc/types";
// 仅在服务器读取失败时提供保守的基础选项；正常选择以服务器目录为准。
const FALLBACK_TYPES: Record<Engine, string[]> = {
  mysql: ["tinyint", "smallint", "mediumint", "int", "bigint", "boolean", "decimal", "float", "double", "varchar", "char", "text", "mediumtext", "longtext", "date", "time", "datetime", "timestamp", "json", "blob", "mediumblob", "longblob"],
  postgres: ["smallint", "integer", "bigint", "boolean", "numeric", "real", "double precision", "varchar", "char", "text", "date", "time", "timetz", "timestamp", "timestamptz", "interval", "json", "jsonb", "bytea", "uuid", "inet", "cidr", "macaddr"],
  sqlite: ["integer", "int", "bigint", "real", "numeric", "decimal", "text", "varchar", "char", "blob", "boolean", "date", "datetime", "timestamp", "any"],
  dameng: ["tinyint","smallint","int","bigint","bit","decimal","real","double","varchar","char","clob","date","time","timestamp","binary","varbinary","blob"],
  mongodb: [], redis: [], kafka: [], rabbitmq: [], rocketmq: [],
};
export const defaultColumnType = (engine: Engine) => engine === "sqlite" ? "text" : "varchar";
export const hasLength = (type: string) => ["varchar", "char"].includes(type);
export const hasPrecision = (engine: Engine, type: string) => engine !== "sqlite" && ["decimal", "numeric"].includes(type);
export const hasTimePrecision = (engine: Engine, type: string) => engine !== "sqlite" && ["time", "timetz", "datetime", "timestamp", "timestamptz"].includes(type);
export const supportsIdentity = (engine: Engine, type: string) => (engine === "sqlite" ? ["integer"] : engine === "postgres" ? ["smallint", "integer", "bigint"] : ["tinyint", "smallint", "mediumint", "int", "integer", "bigint"]).includes(type);
export const typeHint = (engine: Engine) => engine === "sqlite"
  ? tr("SQLite 普通表按类型亲和性处理；NUMERIC 不是定点精度约束。日期/JSON 通常存为 TEXT，布尔值通常存为 INTEGER（0/1）。STRICT 表仅支持 INT、INTEGER、REAL、TEXT、BLOB、ANY，请通过 SQL 管理。")
  : engine === "dameng" ? tr("DM8 原生常用类型；IDENTITY 自增适用于整数列。时区与复杂类型通过 SQL 管理。") : engine === "postgres" ? tr("类型按当前数据库发现，扩展类型需已安装且有使用权限；timestamp 与 timestamptz、json 与 jsonb 分别保留。数组及复杂类型参数通过 SQL 管理。") : tr("类型按服务器版本筛选；自增仅适用于整数列。");


const DESCRIPTIONS:Record<string,string>={tinyint:tr("1 字节整数"),smallint:tr("2 字节整数"),mediumint:tr("3 字节整数"),int:tr("4 字节整数"),integer:tr("整数"),bigint:tr("8 字节整数"),boolean:tr("布尔值"),decimal:tr("精确定点数"),numeric:tr("精确数值"),float:tr("单精度浮点数"),real:tr("单精度浮点数"),double:tr("双精度浮点数"),'double precision':tr("双精度浮点数"),varchar:tr("可变长度字符串"),char:tr("固定长度字符串"),text:tr("文本"),mediumtext:tr("中等长度文本"),longtext:tr("长文本"),date:tr("日期"),time:tr("不带时区的时间"),timetz:tr("带时区的时间"),datetime:tr("日期时间"),timestamp:tr("日期时间"),timestamptz:tr("带时区的日期时间"),interval:tr("时间间隔"),json:tr("JSON 文档"),jsonb:tr("二进制 JSON 文档"),blob:tr("二进制数据"),mediumblob:tr("中等长度二进制数据"),longblob:tr("长二进制数据"),bytea:tr("二进制数据"),uuid:tr("唯一标识符"),inet:tr("IP 地址"),cidr:tr("网络地址"),macaddr:tr("MAC 地址"),any:tr("任意值"),enum:tr("枚举值列表"),set:tr("集合值列表"),binary:tr("固定长度二进制"),varbinary:tr("可变长度二进制")};
const typeNameKey=(name:string)=>JSON.stringify((name.match(/"(?:[^"]|"")*"|[^.]+/g)??[]).map(v=>{v=v.trim();return v.startsWith('"')?v.slice(1,-1).replace(/""/g,'"'):v.toLowerCase();}));
export function availableTypeOptions(engine:Engine,catalog?:DataTypeCatalog,current?:string):DataTypeOption[]{
 const basics=[...FALLBACK_TYPES[engine],...(engine==='mysql'?['enum','set','binary','varbinary']:[])];
 const types=catalog?.types??basics.filter(t=>!['json','jsonb'].includes(t)).map(name=>({name,label:name,description:(DESCRIPTIONS[name]??tr("声明类型"))+tr(" · 未核验"),category:tr("基础类型"),arguments:(['enum','set'].includes(name)?'values':hasLength(name)||['binary','varbinary'].includes(name)?'length':hasPrecision(engine,name)?'precision':hasTimePrecision(engine,name)?'temporal':'none') as DataTypeOption['arguments'],defaultArguments:['enum','set'].includes(name)?tr("'值1'"):['varchar','varbinary'].includes(name)?'255':['char','binary'].includes(name)?'1':hasPrecision(engine,name)?'10,0':''}));
 if(current&&!types.some(t=>t.name===current)){
   const aliases:Record<string,string>={'character varying':'varchar','character':'char','timestamp without time zone':'timestamp','timestamp with time zone':'timestamptz','time without time zone':'time','time with time zone':'timetz',int4:'integer',int8:'bigint',int2:'smallint',bool:'boolean'};
   const known=types.find(t=>typeNameKey(t.name)===typeNameKey(current)||(!current.includes('.')&&t.label===current)||t.name===aliases[current.toLowerCase()]);
   if(known)return types.map(t=>t===known?{...t,name:current}:t);
   return [{name:current,label:current,description:tr("当前声明 · 不在可用列表"),category:tr("当前声明"),arguments:'none',defaultArguments:'',unavailable:true},...types];
 }
 return types;
}
export const typeOptionText=(type:DataTypeOption)=>`${type.label} · ${type.description}`;
