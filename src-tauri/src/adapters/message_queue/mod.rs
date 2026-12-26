mod http;
mod kafka;
pub mod model;
mod rabbit;
mod rocket;
use crate::{
    adapters::{ConnectionParams, DbAdapter, QueryContext, QueryOutcome, SqlParams},
    error::{AppError, AppResult},
    meta::{value::DbValue, DatabaseMeta, Engine, InfoEntry, TableMeta, TableRef},
};
use async_trait::async_trait;
use model::*;
use serde_json::Value;
use std::time::Duration;
enum Client {
    Kafka(rskafka::client::Client),
    Http(http::Http),
}
pub struct MessageQueueAdapter {
    client: Client,
    engine: Engine,
    timeout: u64,
}
impl MessageQueueAdapter {
    pub async fn connect(p: &ConnectionParams) -> AppResult<Self> {
        let timeout = p.network.query_timeout();
        let client = if p.engine == Engine::Kafka {
            Client::Kafka(
                tokio::time::timeout(
                    Duration::from_secs(p.network.connect_timeout()),
                    kafka::connect(p),
                )
                .await
                .map_err(|_| invalid(crate::i18n::tr!("Kafka 连接超时，请检查广播地址和认证")))??,
            )
        } else {
            Client::Http(http::Http::connect(p).await?)
        };
        Ok(Self {
            client,
            engine: p.engine,
            timeout,
        })
    }
    pub async fn catalog(&self, scope: Option<&str>) -> AppResult<Catalog> {
        let scopes = match &self.client {
            Client::Kafka(_) => vec!["cluster".into()],
            Client::Http(h) if self.engine == Engine::Rabbitmq => rabbit::scopes(h).await?,
            _ => vec!["cluster".into()],
        };
        let scope = scope
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
            .or_else(|| scopes.first().cloned())
            .ok_or_else(|| invalid(crate::i18n::tr!("当前账号没有可访问的命名空间")))?;
        if !scopes.contains(&scope) {
            return Err(invalid(crate::i18n::tr!("命名空间不存在或当前账号无权访问")));
        }
        let mut objects = match &self.client {
            Client::Kafka(c) => kafka::objects(c).await?,
            Client::Http(h) if self.engine == Engine::Rabbitmq => {
                rabbit::objects(h, &scope).await?
            }
            Client::Http(h) => rocket::objects(h).await?,
        };
        objects.sort_by(|a, b| a.kind.cmp(&b.kind).then(a.name.cmp(&b.name)));
        let limited = objects.len() > 5000;
        objects.truncate(5000);
        let clusters = if let Client::Http(h) = &self.client {
            if self.engine == Engine::Rocketmq {
                let v = rocket::cluster(h).await?;
                v.get("clusterInfo")
                    .and_then(|v| v.get("clusterAddrTable"))
                    .or_else(|| v.get("clusterAddrTable"))
                    .and_then(Value::as_object)
                    .map(|v| v.keys().cloned().collect())
                    .unwrap_or_default()
            } else {
                vec![]
            }
        } else {
            vec![]
        };
        Ok(Catalog {
            engine: self.engine,
            scopes,
            scope,
            objects,
            limited,
            clusters,
            capabilities: Capabilities {
                read: true,
                read_changes_state: self.engine == Engine::Rabbitmq,
                publish: true,
                create: true,
                delete: true,
                purge: self.engine == Engine::Rabbitmq,
                bindings: self.engine == Engine::Rabbitmq,
                consumers: self.engine != Engine::Kafka,
            },
        })
    }
    pub async fn inspect(&self, scope: &str, name: &str, kind: &str) -> AppResult<String> {
        model::name(name)?;
        self.validate_scope(scope).await?;
        let value = match &self.client {
            Client::Kafka(c) => kafka::inspect(c, name).await?,
            Client::Http(h) if self.engine == Engine::Rabbitmq => {
                rabbit::inspect(h, scope, name, kind).await?
            }
            Client::Http(h) => rocket::inspect(h, name).await?,
        };
        Ok(value.to_string())
    }
    async fn validate_scope(&self, scope: &str) -> AppResult<()> {
        if self.engine == Engine::Rabbitmq {
            if let Client::Http(h) = &self.client {
                if !rabbit::scopes(h).await?.iter().any(|s| s == scope) {
                    return Err(invalid(crate::i18n::tr!("VHost 不存在或无权访问")));
                }
            }
        } else if scope != "cluster" {
            return Err(invalid(crate::i18n::tr!("消息引擎命名空间无效")));
        }
        Ok(())
    }
    pub async fn read(&self, r: &Read) -> AppResult<Page> {
        name(&r.name)?;
        self.validate_scope(&r.scope).await?;
        if !(1..=200).contains(&r.limit) {
            return Err(invalid(crate::i18n::tr!("一次读取数量范围为 1～200")));
        }
        match &self.client {
            Client::Kafka(c) => kafka::read(c, r).await,
            Client::Http(h) if self.engine == Engine::Rabbitmq => rabbit::read(h, r).await,
            Client::Http(h) => rocket::read(h, r).await,
        }
    }
    pub async fn mutate(&self, m: &Mutation) -> AppResult<Value> {
        name(&m.name)?;
        self.validate_scope(&m.scope).await?;
        if !["create", "delete", "purge", "bind", "publish"].contains(&m.action.as_str()) {
            return Err(invalid(crate::i18n::tr!("不支持的消息系统操作")));
        }
        if m.properties_json
            .as_ref()
            .is_some_and(|s| s.len() > 64 * 1024)
        {
            return Err(invalid(crate::i18n::tr!("属性最大 64 KiB")));
        }
        match &self.client {
            Client::Kafka(c) => kafka::mutate(c, m).await,
            Client::Http(h) if self.engine == Engine::Rabbitmq => rabbit::mutate(h, m).await,
            Client::Http(h) => rocket::mutate(h, m).await,
        }
    }
    pub fn timeout(&self) -> Duration {
        Duration::from_secs(self.timeout.min(120))
    }
}
fn mq_info(section: &str, key: &str, value: String) -> InfoEntry {
    InfoEntry { section: section.into(), key: key.into(), value }
}

fn rabbit_overview_metrics(result: &Value) -> Vec<InfoEntry> {
    let mut entries = vec![mq_info(crate::i18n::tr!("消息系统"), crate::i18n::tr!("连接类型"), crate::i18n::tr!("RabbitMQ · 管理 API").into())];
    for (key, label) in [("rabbitmq_version", crate::i18n::tr!("版本")), ("management_version", crate::i18n::tr!("管理插件版本")), ("node", crate::i18n::tr!("当前节点")), ("cluster_name", crate::i18n::tr!("集群"))] {
        if let Some(value) = result[key].as_str() {
            entries.push(mq_info(crate::i18n::tr!("消息系统"), label, value.into()));
        }
    }
    let before_metrics = entries.len();
    for (section, group, key, label) in [
        (crate::i18n::tr!("连接"), "object_totals", "connections", crate::i18n::tr!("可见连接数")),
        (crate::i18n::tr!("连接"), "object_totals", "channels", crate::i18n::tr!("可见通道数")),
        (crate::i18n::tr!("连接"), "object_totals", "consumers", crate::i18n::tr!("可见消费者数")),
        (crate::i18n::tr!("对象统计"), "object_totals", "queues", crate::i18n::tr!("可见队列数")),
        (crate::i18n::tr!("对象统计"), "object_totals", "exchanges", crate::i18n::tr!("可见交换机数")),
        (crate::i18n::tr!("消息指标"), "queue_totals", "messages", crate::i18n::tr!("可见消息总数")),
        (crate::i18n::tr!("消息指标"), "queue_totals", "messages_ready", crate::i18n::tr!("待投递消息数")),
        (crate::i18n::tr!("消息指标"), "queue_totals", "messages_unacknowledged", crate::i18n::tr!("未确认消息数")),
        (crate::i18n::tr!("消息指标"), "message_stats", "publish", crate::i18n::tr!("累计发布消息数")),
        (crate::i18n::tr!("消息指标"), "message_stats", "ack", crate::i18n::tr!("累计确认消息数")),
    ] {
        let value = &result[group][key];
        if value.is_number() {
            entries.push(mq_info(section, label, value.to_string()));
        }
    }
    if entries.len() == before_metrics {
        entries.push(mq_info(crate::i18n::tr!("消息指标"), crate::i18n::tr!("可见统计"), crate::i18n::tr!("服务未返回可见统计，请检查统计配置与账号权限").into()));
    }
    entries
}

fn rocket_overview_metrics(result: &Value) -> Vec<InfoEntry> {
    let cluster = result.get("clusterInfo").unwrap_or(result);
    let mut entries = vec![mq_info(crate::i18n::tr!("消息系统"), crate::i18n::tr!("连接类型"), "RocketMQ · Dashboard 2.x".into())];
    if let Some(clusters) = cluster["clusterAddrTable"].as_object() {
        entries.push(mq_info(crate::i18n::tr!("集群"), crate::i18n::tr!("可见集群数"), clusters.len().to_string()));
    }
    if let Some(brokers) = cluster["brokerAddrTable"].as_object() {
        entries.push(mq_info(crate::i18n::tr!("集群"), crate::i18n::tr!("可见 Broker 组数"), brokers.len().to_string()));
    }
    if entries.len() == 1 {
        entries.push(mq_info(crate::i18n::tr!("集群"), crate::i18n::tr!("可见统计"), crate::i18n::tr!("Dashboard 未返回可见集群统计").into()));
    }
    entries
}

#[cfg(test)]
mod server_overview_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn server_overview_rabbit_distinguishes_missing_and_zero() {
        let rows = rabbit_overview_metrics(&json!({
            "rabbitmq_version": "4.0.8",
            "object_totals": {"connections": 0, "consumers": 3, "queues": null},
            "queue_totals": {"messages_ready": 18},
            "message_stats": {"publish": 9_007_199_254_740_993u64},
            "token": "private",
            "listeners": [{"port": 15672}],
        }));
        let actual: Vec<_> = rows.iter().skip(1).map(|row| (row.key.as_str(), row.value.as_str())).collect();
        assert_eq!(actual, [
            ("版本", "4.0.8"),
            ("可见连接数", "0"),
            ("可见消费者数", "3"),
            ("待投递消息数", "18"),
            ("累计发布消息数", "9007199254740993"),
        ]);
        assert_eq!(rabbit_overview_metrics(&json!({}))[1].key, "可见统计");
    }

    #[test]
    fn server_overview_rocket_accepts_nested_and_legacy_cluster_payloads() {
        let cluster = json!({
            "clusterAddrTable": {"cluster1": ["broker1"], "cluster2": ["broker2"]},
            "brokerAddrTable": {"broker1": {"brokerAddrs": {"0": "10.0.0.1:10911"}}},
        });
        for input in [&cluster, &json!({"clusterInfo": cluster.clone()})] {
            let rows = rocket_overview_metrics(input);
            assert_eq!(rows.len(), 3);
            assert_eq!(rows[1].value, "2");
            assert_eq!(rows[2].value, "1");
        }
        assert_eq!(rocket_overview_metrics(&json!({}))[1].key, "可见统计");
    }
}

fn unsupported() -> AppError {
    invalid(crate::i18n::tr!("消息队列使用消息工作区，不支持 SQL、表结构或数据库同步操作"))
}
#[async_trait]
impl DbAdapter for MessageQueueAdapter {
    fn message_queue(&self) -> Option<&MessageQueueAdapter> {
        Some(self)
    }
    fn engine(&self) -> Engine {
        self.engine
    }
    fn quote_ident(&self, name: &str) -> String {
        name.into()
    }
    fn placeholder(&self, _: usize) -> String {
        "?".into()
    }
    fn null_safe_eq(&self, _: &str, _: &str) -> String {
        "".into()
    }
    async fn ping(&self) -> AppResult<()> {
        match &self.client {
            Client::Kafka(c) => {
                c.list_topics().await.map_err(kafka::error)?;
            }
            Client::Http(h) if self.engine == Engine::Rabbitmq => {
                h.request(reqwest::Method::GET, &["api", "overview"], &[], None)
                    .await?;
            }
            Client::Http(h) => {
                rocket::cluster(h).await?;
            }
        }
        Ok(())
    }
    async fn server_version(&self) -> AppResult<String> {
        Ok(match &self.client {
            Client::Kafka(_) => crate::i18n::tr!("Kafka · 原生协议").into(),
            Client::Http(h) if self.engine == Engine::Rabbitmq => h
                .request(reqwest::Method::GET, &["api", "overview"], &[], None)
                .await?["rabbitmq_version"]
                .as_str()
                .unwrap_or("RabbitMQ")
                .into(),
            _ => "RocketMQ · Dashboard 2.x".into(),
        })
    }
    async fn list_databases(&self) -> AppResult<Vec<DatabaseMeta>> {
        let names = if let Client::Http(h) = &self.client {
            if self.engine == Engine::Rabbitmq {
                rabbit::scopes(h).await?
            } else {
                vec!["cluster".into()]
            }
        } else {
            vec!["cluster".into()]
        };
        Ok(names
            .into_iter()
            .map(|name| DatabaseMeta {
                name,
                charset: None,
                collation: None,
                comment: None,
            })
            .collect())
    }
    async fn list_tables(&self, _: &str) -> AppResult<Vec<TableRef>> {
        Err(unsupported())
    }
    async fn introspect_table(&self, _: &str, _: Option<&str>, _: &str) -> AppResult<TableMeta> {
        Err(unsupported())
    }
    async fn server_info(&self) -> AppResult<Vec<InfoEntry>> {
        match &self.client {
            Client::Kafka(client) => {
                let topics = client.list_topics().await.map_err(kafka::error)?;
                let partitions: usize = topics.iter().map(|topic| topic.partitions.len()).sum();
                Ok(vec![
                    mq_info(crate::i18n::tr!("消息系统"), crate::i18n::tr!("连接类型"), crate::i18n::tr!("Kafka · 原生协议").into()),
                    mq_info(crate::i18n::tr!("对象统计"), crate::i18n::tr!("可见 Topic 数"), topics.len().to_string()),
                    mq_info(crate::i18n::tr!("对象统计"), crate::i18n::tr!("可见分区数"), partitions.to_string()),
                ])
            }
            Client::Http(http) if self.engine == Engine::Rabbitmq => {
                let result = http.request(reqwest::Method::GET, &["api", "overview"], &[], None).await?;
                Ok(rabbit_overview_metrics(&result))
            }
            Client::Http(http) => {
                let result = rocket::cluster(http).await?;
                Ok(rocket_overview_metrics(&result))
            }
        }
    }

    async fn database_info(&self, database: &str) -> AppResult<Vec<InfoEntry>> {
        self.validate_scope(database).await?;
        self.server_info().await
    }
    async fn query_page(
        &self,
        _: &str,
        _: &str,
        _: u64,
        _: u32,
        _: &QueryContext,
    ) -> AppResult<QueryOutcome> {
        Err(unsupported())
    }
    async fn execute_affected(&self, _: &str, _: &str) -> AppResult<QueryOutcome> {
        Err(unsupported())
    }
    async fn execute_statements(&self, _: &str, _: &[String]) -> AppResult<()> {
        Err(unsupported())
    }
    async fn execute_transaction(&self, _: &str, _: &[SqlParams]) -> AppResult<u64> {
        Err(unsupported())
    }
    async fn cancel(&self, _: u64) -> AppResult<()> {
        Ok(())
    }
    async fn fetch_full_value(&self, _: &str, _: &str) -> AppResult<Option<DbValue>> {
        Err(unsupported())
    }
}
