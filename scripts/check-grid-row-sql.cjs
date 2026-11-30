const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const cache=new Map();
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;const m={exports:{}};cache.set(file,m);const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;new Function('module','exports','require',code)(m,m.exports,n=>load(path.resolve(path.dirname(file),n+'.ts')));return m.exports;}
const {serializeRowSql,rowSqlLiteral}=load('src/features/grid/rowSql.ts');
const col=(name,kind='string',extra={})=>({name,ordinal:1,rawType:kind==='string'?'varchar(200)':kind==='int'?'bigint':kind,canonical:kind==='int'?{kind,bits:64,unsigned:false}:kind==='time'||kind==='dateTime'?{kind,tz:false}:{kind},nullable:true,autoIncrement:false,unsigned:false,generated:false,...extra});
const meta=(columns,extra={})=>({name:'items',kind:'table',columns,primaryKey:['id'],indexes:[],foreignKeys:[],rawDdl:null,...extra});
const options=(extra={})=>({engine:'mysql',database:'db',kind:'insert',table:meta([col('id','int',{autoIncrement:true}),col('note')]),columns:[{name:'id',rawType:'bigint'},{name:'note',rawType:'varchar'}],rows:[[['int',7],['text',"O'Brien\\path\r\n中文😀"]]],...extra});
for(const engine of ['mysql','postgres','sqlite','dameng']){
 const result=serializeRowSql(options({engine,schema:engine==='postgres'?'app':engine==='dameng'?'APP':null}));
 assert.equal(result.statements.length,1);assert.deepEqual(result.omittedColumns,['id']);assert(result.sql.endsWith(';'));
 assert(!result.sql.match(/\([`"]id[`"],/),'自增列默认略过');
 assert(result.sql.includes(engine==='mysql'?'`db`.`items`':engine==='postgres'?'"app"."items"':engine==='dameng'?'"APP"."items"':'"items"'));
 const updated=serializeRowSql(options({engine,kind:'update'}));
 assert(updated.sql.includes(engine==='mysql'?'WHERE `id` = 7':'WHERE "id" = 7'));
 assert(!updated.sql.includes(engine==='mysql'?'SET `id`':'SET "id"'));
}
const text="O'Brien\\path\r\n中文😀";
assert.equal(rowSqlLiteral('mysql',['text',text],col('note')),`CONVERT(X'${Buffer.from(text).toString('hex')}' USING utf8mb4)`);
assert.equal(rowSqlLiteral('mysql',['text',"O'Brien 中文😀"],col('note')),"'O''Brien 中文😀'");
for(const noBackslashEscapes of [false,true])for(const value of ["O'Brien 中文😀","x'); DROP TABLE t;--",String.raw`literal\n\0\\`,"line\r\nbreak",'a\0b','a\x1ab']){
 const sql=rowSqlLiteral('mysql',['text',value],col('note'));
 // Both SQL modes receive the same mode-independent token: quoted text has
 // no escape-sensitive bytes; CONVERT contains hexadecimal digits only.
 const hex=sql.match(/^CONVERT\(X'([0-9a-f]*)' USING utf8mb4\)$/);
 const decoded=hex?Buffer.from(hex[1],'hex').toString('utf8'):sql.slice(1,-1).replace(/''/g,"'");
 if(!hex)assert(!/[\\\x00-\x1f\x7f]/.test(sql));
 assert.equal(decoded,value,`NO_BACKSLASH_ESCAPES=${noBackslashEscapes}`);
}
assert.equal(rowSqlLiteral('postgres',['text',text],col('note')),`E'O''Brien\\\\path\r\n中文😀'`);
for(const engine of ['sqlite','dameng'])assert.equal(rowSqlLiteral(engine,['text',text],col('note')),`'O''Brien\\path\r\n中文😀'`);
assert.equal(rowSqlLiteral('sqlite',['text','a\0b'],col('n')),"CAST(X'610062' AS TEXT)");
for(const engine of ['postgres','dameng'])assert.throws(()=>rowSqlLiteral(engine,['text','a\0b'],col('n')),/NUL/);
assert.throws(()=>rowSqlLiteral('mysql',['text','\ud800'],col('n')),/Unicode/);
assert.throws(()=>rowSqlLiteral('sqlite',['text','\udc00'],col('n')),/Unicode/);
assert.equal(rowSqlLiteral('mysql',['int','-9223372036854775808'],col('n','int')),'-9223372036854775808');
assert.equal(rowSqlLiteral('dameng',['uint','18446744073709551615'],col('n','decimal')),'18446744073709551615');
assert.equal(rowSqlLiteral('postgres',['decimal','12345678901234567890.0000123456789'],col('n','decimal')),'12345678901234567890.0000123456789');
assert.equal(rowSqlLiteral('sqlite',['float',-0],col('n','float')),'-0.0');
for(const value of [['int',9007199254740992],['uint','-1'],['int','9223372036854775808'],['decimal','1);DROP TABLE t;--'],['decimal',1.1],['float',Infinity],['float',NaN]])assert.throws(()=>rowSqlLiteral('mysql',value,col('n','decimal')));
const bytes=col('bin','binary');
assert.equal(rowSqlLiteral('mysql',['bytes','0x007f80ff'],bytes),"X'007f80ff'");
assert.equal(rowSqlLiteral('sqlite',['bytes','0x'],bytes),"X''");
assert.equal(rowSqlLiteral('postgres',['bytes','0x007f80ff'],bytes),"decode('007f80ff', 'hex')");
assert.equal(rowSqlLiteral('dameng',['bytes','0x007f80ff'],bytes),"HEXTORAW('007f80ff')");
for(const value of ['0xF','0xGG',[]])assert.throws(()=>rowSqlLiteral('sqlite',['bytes',value],bytes));
assert.throws(()=>rowSqlLiteral('postgres',['bytes','0x01'],col('n')),/字节值/);
const bit=width=>col('bits','bool',{rawType:`bit(${width})`});
assert.equal(rowSqlLiteral('mysql',['uint','18446744073709551615'],bit(64)),"b'"+'1'.repeat(64)+"'");
assert.equal(rowSqlLiteral('mysql',['bytes','0x00ff'],bit(16)),"b'0000000011111111'");
assert.equal(rowSqlLiteral('mysql',['bool',false],bit(1)),"b'0'");
assert.throws(()=>rowSqlLiteral('mysql',['uint',2],bit(1)),/BIT/);
assert.throws(()=>rowSqlLiteral('mysql',['bytes','0x'],bit(1)),/位值/);
assert.equal(rowSqlLiteral('postgres',['text','00101'],col('b','unknown',{rawType:'varbit'})),"B'00101'");
assert.throws(()=>rowSqlLiteral('postgres',['uint',1],bit(8)),/推测/);
assert.equal(rowSqlLiteral('postgres',['bool',true],col('b','bool')),'TRUE');
assert.equal(rowSqlLiteral('dameng',['bool',false],col('b','bool')),'0');
const json='{"big":18446744073709551615,"text":"中文\\n"}';
assert.equal(rowSqlLiteral('postgres',['json',json],col('j','json',{rawType:'jsonb'})),`E'${json.replace(/\\/g,'\\\\')}'::jsonb`);
assert(rowSqlLiteral('mysql',['json',json],col('j','json')).includes(Buffer.from(json).toString('hex')));
assert.throws(()=>rowSqlLiteral('postgres',['json','{broken}'],col('j','json')),/JSON/);
assert.throws(()=>rowSqlLiteral('postgres',['json','[1,2]'],col('j','unknown',{rawType:'int4[]'})),/类型/);
assert.equal(rowSqlLiteral('postgres',['date','2026-11-17'],col('d','date')),"E'2026-11-17'::date");
assert.equal(rowSqlLiteral('postgres',['datetime','2026-11-17T10:11:12.123456+00:00'],col('d','dateTime',{canonical:{kind:'dateTime',tz:true}})),"E'2026-11-17T10:11:12.123456+00:00'::timestamptz");
assert.equal(rowSqlLiteral('dameng',['time','10:11:12.123456'],col('d','time')),"TIME '10:11:12.123456'");
assert.equal(rowSqlLiteral('dameng',['datetime','2026-11-17 10:11:12.123456'],col('d','dateTime')),"TIMESTAMP '2026-11-17 10:11:12.123456'");
assert.equal(rowSqlLiteral('sqlite',['date','2026-11-17'],col('d','date')),"'2026-11-17'");
assert.equal(rowSqlLiteral('postgres',['uuid','b78cd72f-c930-4ba8-b92b-f270a67d962d'],col('u','uuid')),"E'b78cd72f-c930-4ba8-b92b-f270a67d962d'::uuid");
assert.throws(()=>rowSqlLiteral('sqlite',['uuid','not uuid'],col('u','uuid')),/UUID/);
assert.equal(rowSqlLiteral('postgres',['null',null],col('n')),'NULL');
for(const tag of ['trunc','readonly','unknown'])assert.throws(()=>rowSqlLiteral('sqlite',[tag,'x'],col('n')));
assert.throws(()=>serializeRowSql(options({rows:[[['int',7],['trunc','x']]]})),/截断/);
assert.throws(()=>serializeRowSql(options({rows:[[['readonly','x'],['text','ok']]]})),/只读/);
assert.throws(()=>serializeRowSql(options({rows:[[['int',7]]]})),/数量/);
assert.throws(()=>serializeRowSql(options({table:meta([col('id','int'),col('note')],{kind:'view'})})),/真实表/);
assert.throws(()=>serializeRowSql(options({columns:[{name:'id'},{name:'alias_note'}]})),/不存在/);
assert.throws(()=>serializeRowSql(options({columns:[{name:'id'},{name:'id'}]})),/重复字段/);
assert.throws(()=>serializeRowSql(options({kind:'update',table:meta([col('id','int'),col('note')],{primaryKey:[]})})),/主键/);
assert.throws(()=>serializeRowSql(options({kind:'update',columns:[{name:'note'}],rows:[[['text','x']]]})),/完整主键/);
assert.throws(()=>serializeRowSql(options({kind:'update',rows:[[['null',null],['text','x']]]})),/主键为 NULL/);
assert.throws(()=>serializeRowSql(options({kind:'update',rows:[[['int',7],['text','a']],[['int','7'],['text','b']]]})),/重复主键/);
const multi=meta([col('a','int'),col('b'),col('n','int')],{primaryKey:['a','b']});
const update=serializeRowSql({kind:'update',engine:'postgres',database:'db',table:multi,columns:[{name:'b'},{name:'n'},{name:'a'}],rows:[[['text',"O'Brien"],['int',2],['int',1]]]});
assert.equal(update.sql,`UPDATE "public"."items" SET "n" = 2 WHERE "a" = 1 AND "b" = E'O''Brien';`);
const generated=meta([col('id','int',{autoIncrement:true}),col('note'),col('calculated','int',{generated:true})]);
const generatedOptions={table:generated,columns:[{name:'id'},{name:'note'},{name:'calculated'}],rows:[[['int',1],['text','x'],['int',2]]]};
assert.deepEqual(serializeRowSql(options(generatedOptions)).omittedColumns,['id','calculated']);
assert(!serializeRowSql(options({...generatedOptions,kind:'update'})).sql.includes('calculated'));
const dmColumns=[col('id','int',{autoIncrement:true,generated:undefined}),col('note','string',{generated:undefined}),col('calculated','int',{generated:undefined})];
const dmTable=meta(dmColumns,{rawDdl:'CREATE TABLE "items" ("id" INT IDENTITY(1,1), "note" VARCHAR(20), "calculated" INT GENERATED ALWAYS AS ("id" + 1));'});
assert.deepEqual(serializeRowSql(options({...generatedOptions,engine:'dameng',table:dmTable})).omittedColumns,['id','calculated']);
assert.deepEqual(serializeRowSql(options({...generatedOptions,engine:'dameng',table:{...dmTable,rawDdl:'CREATE TABLE "items" ("id" INT IDENTITY(1,1), "note" VARCHAR(20) DEFAULT CAST(1 AS VARCHAR(20)), "calculated" AS CAST("id" AS INT));'}})).omittedColumns,['id','calculated']);
assert(serializeRowSql(options({...generatedOptions,engine:'dameng',table:dmTable})).warnings.length);
assert.throws(()=>serializeRowSql(options({...generatedOptions,engine:'dameng',table:{...dmTable,rawDdl:'CREATE TABLE "items" ("missing" INT AS (1));'}})),/元数据不一致/);
assert.throws(()=>serializeRowSql(options({...generatedOptions,engine:'dameng',table:{...dmTable,rawDdl:'CREATE TABLE "items" ("calculated" INT AS (1)'}})),/不完整/);
assert.throws(()=>serializeRowSql(options({...generatedOptions,engine:'dameng',table:{...dmTable,rawDdl:'ALTER TABLE "items" GENERATED ALWAYS AS (1);'}})),/定位/);
const legacy=serializeRowSql(options({table:meta([col('id','int',{generated:undefined,autoIncrement:true}),col('note','string',{generated:undefined})])}));assert(legacy.warnings.length);
assert.throws(()=>serializeRowSql(options({engine:'redis'})),/暂不支持/);
const {clipboardValue}=load('src/features/grid/clipboardValue.ts');
for (const [rawType,value] of [['vector(3)','[1,-2.5,3]'],['"vec.qa".halfvec(3)','[1,2,3]'],
  ['"vec""qa"."sparsevec"(3)','{1:2}/3'],['"vec.qa".halfvec(3)[]','[0:1]={"[1,2,3]",NULL}']]) {
  const vector=col('embedding','unknown',{rawType});
  assert.deepEqual(clipboardValue(vector,['text',value],'postgres'),['text',value]);
  assert.throws(()=>clipboardValue(vector,['bytes','0x01'],'postgres'),/向量文本/);
  assert.equal(rowSqlLiteral('postgres',['text',value],vector),"E'"+value+"'::"+rawType);
}
assert.throws(()=>rowSqlLiteral('postgres',['text','[1]'],col('embedding','unknown',{rawType:'vector(3); SELECT 1'})),/暂不支持/);
console.log('PASS 四引擎行 SQL：精确整数/Decimal、NULL、BIT/字节、引号/反斜线/换行/Unicode、JSON/日期时间；真实目标与列匹配、完整复合PK、重复/NULL PK阻断、自增/生成列略过及DM原生定义审查、截断/只读/未知值拒绝');
