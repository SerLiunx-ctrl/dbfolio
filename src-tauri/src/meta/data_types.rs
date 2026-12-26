use super::Engine;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct DataTypeOption {
    pub name: String,
    pub label: String,
    pub description: String,
    pub category: String,
    /// none / length / precision / temporal / values / dimensions
    pub arguments: String,
    pub default_arguments: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct DataTypeCatalog {pub server_version:String,pub types:Vec<DataTypeOption>}
pub fn option(name:&str,description:&str,category:&str,args:&str,default:&str)->DataTypeOption {
    DataTypeOption{name:name.into(),label:name.into(),description:description.into(),category:category.into(),arguments:args.into(),default_arguments:default.into()}
}
pub fn version(value:&str)->Option<(u32,u32,u32)>{
    let value=if value.to_ascii_lowercase().contains("mariadb"){value.strip_prefix("5.5.5-").unwrap_or(value)}else{value};
    let mut parts=value.split(|c:char|!c.is_ascii_digit()).filter(|v|!v.is_empty());
    Some((parts.next()?.parse().ok()?,parts.next()?.parse().ok()?,parts.next().and_then(|s|s.parse().ok()).unwrap_or(0)))
}
pub fn builtin(engine:Engine,server_version:&str)->DataTypeCatalog{
    let mut types=Vec::new();
    let mut add=|n,d,c,a,v|types.push(option(n,d,c,a,v));
    if engine==Engine::Mysql {
        for (n,d) in [("tinyint",crate::i18n::tr!("1 字节整数")),("smallint",crate::i18n::tr!("2 字节整数")),("mediumint",crate::i18n::tr!("3 字节整数")),("int",crate::i18n::tr!("4 字节整数")),("bigint",crate::i18n::tr!("8 字节整数"))] {add(n,d,crate::i18n::tr!("数值"),"none","");}
        add("boolean",crate::i18n::tr!("布尔值；TINYINT(1) 别名"),crate::i18n::tr!("布尔"),"none","");
        add("decimal",crate::i18n::tr!("精确定点数：精度,小数位"),crate::i18n::tr!("数值"),"precision","10,0");add("float",crate::i18n::tr!("单精度浮点数"),crate::i18n::tr!("数值"),"none","");add("double",crate::i18n::tr!("双精度浮点数"),crate::i18n::tr!("数值"),"none","");
        for (n,d,args,default) in [("varchar",crate::i18n::tr!("可变长度字符串"),"length","255"),("char",crate::i18n::tr!("固定长度字符串"),"length","1"),("tinytext",crate::i18n::tr!("短文本"),"none",""),("text",crate::i18n::tr!("文本"),"none",""),("mediumtext",crate::i18n::tr!("中等长度文本"),"none",""),("longtext",crate::i18n::tr!("长文本"),"none",""),("enum",crate::i18n::tr!("枚举值列表"),"values",crate::i18n::tr!("'值1'")),("set",crate::i18n::tr!("集合值列表"),"values",crate::i18n::tr!("'值1'"))] {add(n,d,crate::i18n::tr!("文本"),args,default);}
        add("date",crate::i18n::tr!("日期"),crate::i18n::tr!("日期与时间"),"none","");add("year",crate::i18n::tr!("年份"),crate::i18n::tr!("日期与时间"),"none","");
        let temporal=version(server_version).is_some_and(|v|v>=(5,6,4));
        for n in ["time","datetime","timestamp"]{add(n,if temporal{crate::i18n::tr!("时间；可填 0～6 位小数秒")}else{crate::i18n::tr!("时间；仅秒精度")},crate::i18n::tr!("日期与时间"),if temporal{"temporal"}else{"none"},"");}
        let maria=server_version.to_ascii_lowercase().contains("mariadb");
        if version(server_version).is_some_and(|v|v>=if maria{(10,2,7)}else{(5,7,8)}){add("json",if maria{crate::i18n::tr!("JSON 文档；MariaDB 文本别名")}else{crate::i18n::tr!("原生 JSON 文档；MySQL 5.7.8+")},crate::i18n::tr!("文档"),"none","");}
        if maria {
            for (n,d,min) in [("uuid",crate::i18n::tr!("原生 UUID；MariaDB 10.7+"),(10,7,0)),("inet6",crate::i18n::tr!("IPv6 / IPv4 地址；MariaDB 10.5+"),(10,5,0)),("inet4",crate::i18n::tr!("IPv4 地址；MariaDB 10.10+"),(10,10,0))] {
                if version(server_version).is_some_and(|v|v>=min){add(n,d,crate::i18n::tr!("标识与网络"),"none","");}
            }
        }
        if version(server_version).is_some_and(|v|v>=if maria{(11,7,1)}else{(9,0,0)}){add("vector",if maria{crate::i18n::tr!("向量；MariaDB 11.7.1+")}else{crate::i18n::tr!("向量；MySQL 9.0+")},crate::i18n::tr!("向量"),"dimensions","3");}
        for (n,d,args,default) in [("binary",crate::i18n::tr!("固定长度二进制"),"length","1"),("varbinary",crate::i18n::tr!("可变长度二进制"),"length","255"),("bit",crate::i18n::tr!("位串"),"length","1"),("tinyblob",crate::i18n::tr!("短二进制数据"),"none",""),("blob",crate::i18n::tr!("二进制数据"),"none",""),("mediumblob",crate::i18n::tr!("中等长度二进制数据"),"none",""),("longblob",crate::i18n::tr!("长二进制数据"),"none","")] {add(n,d,crate::i18n::tr!("二进制"),args,default);}
        for n in ["geometry","point","linestring","polygon","multipoint","multilinestring","multipolygon","geometrycollection"]{add(n,crate::i18n::tr!("空间几何类型"),crate::i18n::tr!("空间"),"none","");}
    } else if engine==Engine::Sqlite {
        for (n,d) in [("integer",crate::i18n::tr!("整数亲和性")),("int",crate::i18n::tr!("整数亲和性")),("bigint",crate::i18n::tr!("整数亲和性")),("real",crate::i18n::tr!("浮点亲和性")),("numeric",crate::i18n::tr!("数值亲和性")),("decimal",crate::i18n::tr!("数值亲和性，非定点约束")),("text",crate::i18n::tr!("文本亲和性")),("varchar",crate::i18n::tr!("文本亲和性，长度非强制约束")),("char",crate::i18n::tr!("文本亲和性，长度非强制约束")),("blob",crate::i18n::tr!("二进制/无类型亲和性")),("boolean",crate::i18n::tr!("通常存为整数 0/1")),("date",crate::i18n::tr!("日期声明，通常存为文本")),("datetime",crate::i18n::tr!("日期时间声明，通常存为文本")),("timestamp",crate::i18n::tr!("时间戳声明，通常存为文本")),("any",crate::i18n::tr!("任意值；STRICT 需 SQLite 3.37+"))] {add(n,d,crate::i18n::tr!("SQLite 声明"),"none","");}
    }
    DataTypeCatalog{server_version:server_version.into(),types}
}
pub fn validate_mysql_type(server_version:&str,raw:&str)->crate::error::AppResult<()>{
    let name=raw.trim().split(|c:char|!c.is_ascii_alphanumeric()).next().unwrap_or("").to_ascii_lowercase();
    if ["json","vector","uuid","inet6","inet4"].contains(&name.as_str()) {
        if !builtin(Engine::Mysql,server_version).types.iter().any(|t|t.name==name){return Err(crate::error::AppError::InvalidInput(crate::i18n::fmt!("当前服务器版本 {server_version} 不支持可视化选择的 {name} 类型，请刷新类型或通过 SQL 核对服务器能力", server_version = server_version, name = name)));}
    }
    if ["time","datetime","timestamp"].contains(&name.as_str())&&raw.contains('(')&&!version(server_version).is_some_and(|v|v>=(5,6,4)){
        return Err(crate::error::AppError::InvalidInput(crate::i18n::tr!("此服务器版本不支持时间字段的小数秒精度").into()));
    }
    Ok(())
}
pub fn pg_builtin(name:&str)->Option<DataTypeOption>{
    let (alias,description,category,args,default)=match name {
        "int2"=>("smallint",crate::i18n::tr!("2 字节整数"),crate::i18n::tr!("数值"),"none",""),"int4"=>("integer",crate::i18n::tr!("4 字节整数"),crate::i18n::tr!("数值"),"none",""),"int8"=>("bigint",crate::i18n::tr!("8 字节整数"),crate::i18n::tr!("数值"),"none",""),
        "bool"=>("boolean",crate::i18n::tr!("布尔值"),crate::i18n::tr!("布尔"),"none",""),"numeric"=>("numeric",crate::i18n::tr!("精确数值：精度,小数位"),crate::i18n::tr!("数值"),"precision","10,0"),"float4"=>("real",crate::i18n::tr!("单精度浮点数"),crate::i18n::tr!("数值"),"none",""),"float8"=>("double precision",crate::i18n::tr!("双精度浮点数"),crate::i18n::tr!("数值"),"none",""),"money"=>("money",crate::i18n::tr!("货币值，格式受区域设置影响"),crate::i18n::tr!("数值"),"none",""),
        "varchar"=>("varchar",crate::i18n::tr!("可变长度字符串"),crate::i18n::tr!("文本"),"length","255"),"bpchar"=>("char",crate::i18n::tr!("固定长度字符串"),crate::i18n::tr!("文本"),"length","1"),"text"=>("text",crate::i18n::tr!("不限长度文本"),crate::i18n::tr!("文本"),"none",""),
        "date"=>("date",crate::i18n::tr!("日期"),crate::i18n::tr!("日期与时间"),"none",""),"time"=>("time",crate::i18n::tr!("不带时区的时间"),crate::i18n::tr!("日期与时间"),"temporal",""),"timetz"=>("timetz",crate::i18n::tr!("带时区的时间"),crate::i18n::tr!("日期与时间"),"temporal",""),"timestamp"=>("timestamp",crate::i18n::tr!("不带时区的日期时间"),crate::i18n::tr!("日期与时间"),"temporal",""),"timestamptz"=>("timestamptz",crate::i18n::tr!("带时区的日期时间"),crate::i18n::tr!("日期与时间"),"temporal",""),"interval"=>("interval",crate::i18n::tr!("时间间隔"),crate::i18n::tr!("日期与时间"),"temporal",""),
        "json"=>("json",crate::i18n::tr!("保留原文的 JSON 文档"),crate::i18n::tr!("文档"),"none",""),"jsonb"=>("jsonb",crate::i18n::tr!("二进制 JSON 文档"),crate::i18n::tr!("文档"),"none",""),"xml"=>("xml",crate::i18n::tr!("XML 文档"),crate::i18n::tr!("文档"),"none",""),"bytea"=>("bytea",crate::i18n::tr!("二进制数据"),crate::i18n::tr!("二进制"),"none",""),"bit"=>("bit",crate::i18n::tr!("固定长度位串"),crate::i18n::tr!("二进制"),"length","1"),"varbit"=>("bit varying",crate::i18n::tr!("可变长度位串"),crate::i18n::tr!("二进制"),"length",""),
        "uuid"=>("uuid",crate::i18n::tr!("通用唯一标识符"),crate::i18n::tr!("标识与网络"),"none",""),"inet"=>("inet",crate::i18n::tr!("IP 地址"),crate::i18n::tr!("标识与网络"),"none",""),"cidr"=>("cidr",crate::i18n::tr!("IP 网络地址"),crate::i18n::tr!("标识与网络"),"none",""),"macaddr"=>("macaddr",crate::i18n::tr!("6 字节 MAC 地址"),crate::i18n::tr!("标识与网络"),"none",""),"macaddr8"=>("macaddr8",crate::i18n::tr!("8 字节 MAC 地址"),crate::i18n::tr!("标识与网络"),"none",""),
        "tsvector"=>("tsvector",crate::i18n::tr!("全文检索文档"),crate::i18n::tr!("全文检索"),"none",""),"tsquery"=>("tsquery",crate::i18n::tr!("全文检索条件"),crate::i18n::tr!("全文检索"),"none",""),
        "point"|"line"|"lseg"|"box"|"path"|"polygon"|"circle"=>(name,crate::i18n::tr!("几何对象"),crate::i18n::tr!("空间"),"none",""),
        "int4range"|"int8range"|"numrange"|"tsrange"|"tstzrange"|"daterange"=>(name,crate::i18n::tr!("原生范围类型"),crate::i18n::tr!("范围"),"none",""),
        "int4multirange"|"int8multirange"|"nummultirange"|"tsmultirange"|"tstzmultirange"|"datemultirange"=>(name,crate::i18n::tr!("原生多范围类型"),crate::i18n::tr!("范围"),"none",""),
        _=>return None,
    };Some(option(alias,description,category,args,default))
}
#[cfg(test)]mod tests{
    use super::*;
    #[test] fn mariadb_native_types_are_vendor_and_version_scoped() {
        for (v,expected) in [("8.4.6",vec![]),("10.4.0-MariaDB",vec![]),("10.5.0-MariaDB",vec!["inet6"]),("10.7.0-MariaDB",vec!["uuid","inet6"]),("11.8.9-MariaDB",vec!["uuid","inet6","inet4"])] {
            let types=builtin(Engine::Mysql,v).types;
            for name in ["uuid","inet6","inet4"] {assert_eq!(types.iter().any(|t|t.name==name),expected.contains(&name),"{v} {name}");}
        }
        assert!(validate_mysql_type("8.4.6","INET6").is_err());
        assert!(validate_mysql_type("11.8.9-MariaDB","UUID").is_ok());
    }
    #[test]fn mysql_versions_do_not_offer_future_types(){
        for (v,json,vector) in [("5.6.51",false,false),("5.7.7",false,false),("5.7.8",true,false),("8.4.6",true,false),("9.0.0",true,true),("5.5.5-10.11.9-MariaDB",true,false),("11.7.1-MariaDB",true,true),("unknown",false,false)] {
            let types=builtin(Engine::Mysql,v).types;assert_eq!(types.iter().any(|t|t.name=="json"),json,"{v}");assert_eq!(types.iter().any(|t|t.name=="vector"),vector,"{v}");assert!(types.iter().all(|t|!t.description.is_empty()));
        }
        assert_eq!(builtin(Engine::Mysql,"5.6.3").types.iter().find(|t|t.name=="timestamp").unwrap().arguments,"none");
        assert_eq!(builtin(Engine::Mysql,"5.6.4").types.iter().find(|t|t.name=="timestamp").unwrap().arguments,"temporal");
        assert!(validate_mysql_type("5.7.7","JSON").is_err());assert!(validate_mysql_type("5.7.8","JSON").is_ok());
        assert!(validate_mysql_type("8.4.6","VECTOR(3)").is_err());assert!(validate_mysql_type("9.0.0","VECTOR(3)").is_ok());
        assert!(validate_mysql_type("5.6.3","TIMESTAMP(6)").is_err());
    }
}
