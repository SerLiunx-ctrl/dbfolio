import { tr } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { connectionBridge } from "./connectionBridge";
import { errorText, updateTask, useTaskStore, isTaskActive, isBackgroundTask, type TaskKind, type TaskProgress } from "../stores/useTaskStore";

const commands: Record<string, [TaskKind, string]> = {
  mq_catalog:["查询",tr("刷新消息对象")],mq_inspect:["查询",tr("读取消息诊断")],mq_read:["查询",tr("读取消息")],mq_mutate:["修改",tr("消息系统操作")],mq_export:["导出",tr("导出已加载消息")],
  dictionary_collect:['元数据',tr("采集数据字典")], dictionary_export:['导出',tr("导出数据字典")],
  er_ai_suggest:['AI',tr("ER 关联识别")],er_ai_verify:['AI',tr("ER 采用前核对")],
  database_design_generate: ['AI', tr("生成数据库设计方案")],
  database_design_import: ['元数据', tr("导入 MySQL 表结构")],
  database_design_trial: ['修改', tr("试建数据库设计")],
  updater_download:['更新',tr("下载软件更新")],
  sql_import_preview: ['导入',tr("预检 SQL 文件")],sql_import_execute:['导入',tr("导入 SQL 文件")],mysql_procedure_call:['修改',tr("调用存储过程")],
  export_sql: ["导出", tr("导出 SQL 文件")],
  transaction_execute: ["查询", tr("事务内执行 SQL")],
  query_ai: ["AI", tr("智能生成")],
  analysis_query: ["查询", tr("分析查询")],
  generation_generate:["生成",tr("生成测试数据")],generation_write:["修改",tr("写入生成数据")],generation_export:["导出",tr("导出生成数据")],generation_suggest:["AI",tr("AI 配置生成规则")],ai_models:["AI",tr("获取模型列表")],ai_test:["AI",tr("测试 AI 服务")],
  mongo_inspect:["查询",tr("MongoDB 集合分析")], mongo_create_index:["修改",tr("MongoDB 创建索引")], mongo_transfer:["导出",tr("MongoDB 文件传输")],
  mongo_find:["查询",tr("MongoDB 查询")], mongo_next:["查询",tr("MongoDB 下一批")], mongo_write:["修改",tr("MongoDB 文档修改")],
  query_execute: ["查询", tr("执行 SQL")], query_fetch_page: ["查询", tr("读取数据页")], query_explain: ["查询", tr("执行计划")],
  import_csv: ["导入", tr("CSV 导入")], export_data: ["导出", tr("导出数据")],
  sync_compare_schema: ["同步", tr("比较表结构")], sync_preview_schema: ["同步", tr("生成结构脚本")],
  sync_execute_schema: ["同步", tr("同步表结构")], sync_compare_data: ["同步", tr("比较表数据")], sync_execute_data: ["同步", tr("同步表数据")],
};
function describeResult(value: unknown): { result?: string; error?: string } {
  if (!value || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  const errors: string[] = [];
  if (v.error) errors.push(String(v.error));
  if (Array.isArray(v.tables)) for (const table of v.tables) if (table.error) errors.push(`${table.table}: ${table.error}`);
  let result = tr("操作完成");
  if (typeof v.uncertain === "number") result = tr("已提交 {0}，失败 {1}，待核对 {2}，未尝试 {3}{4}", v.inserted, v.failed, v.uncertain, v.unattempted, v.cancelled ? tr(" · 已停止") : "");
  else if (typeof v.count === "number" && typeof v.id === "string" && typeof v.bytes === "number") result = tr("已生成 {0} 条，尚未写入", v.count);
  else if (typeof v.inserted === "number") result = tr("已提交 {0} 行，跳过 {1} 行", v.inserted, v.skipped ?? 0);
  else if (typeof v.rows === "number") result = tr("已导出 {0} 行 · {1}", v.rows, v.path);
  else if (Array.isArray(v.rows)) result = v.affected == null ? tr("返回 {0} 行", v.rows.length) : tr("影响 {0} 行", v.affected);
  else if (typeof v.executed === "number") result = tr("已执行 {0} 条，失败 {1} 条", v.executed, v.failed);
  else if (v.backupDirectory) result = tr("回滚材料：{0}", v.backupDirectory);
  return { result, error: errors.length ? errors.join("\n") : undefined };
}
export async function trackedInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const request = (args?.request ?? args ?? {}) as Record<string, unknown>;
  const source = request.source as { sessionId?: string } | undefined;
  const target = (request.target ?? (request.plan as {target?:unknown}|undefined)?.target) as { sessionId?: string } | undefined;
  const sessionIds = [...new Set([request.sessionId, args?.sessionId, source?.sessionId, target?.sessionId].filter((id): id is string => typeof id === "string"))];
  const networkOperation = command !== "generation_export" && !command.startsWith("session_") && !command.startsWith("query_history") && command !== "query_cancel" && command !== "transaction_finish";
  if (networkOperation && sessionIds.some(id => connectionBridge.isOffline?.(id))) {
    throw { code: "E_CONN", message: tr("连接已断开，编辑内容已保留。请重新连接后再操作。") };
  }
  const spec = command === "mongo_transfer" ? [request.direction === "import" ? "导入" : "导出", "MongoDB " + tr(request.direction === "import" ? "导入" : "导出")] as [TaskKind,string] : commands[command];
  if (!spec) {
    try { return await invoke<T>(command, args); }
    catch (error) { if (networkOperation) connectionBridge.onFailure?.(sessionIds); throw error; }
  }
  const background = isBackgroundTask({ kind: spec[0] }) ||
    ["generation_write", "mongo_create_index", "mongo_inspect", "database_design_trial"].includes(command);
  const id = crypto.randomUUID();
  const tab = connectionBridge.currentTab?.();
  const originTabId=args?.originTabId as string|undefined;
  const tabId = originTabId ?? ((spec[0]==="同步" || command==="query_ai" || command==="export_sql") ? undefined : tab && sessionIds.includes(tab.sessionId) && (!request.database || request.database === tab.database) ? tab.id : undefined);
  const queryLabel = spec[0] === "查询" && typeof request.sql === "string" ? " · " + request.sql.replace(/\s+/g, " ").trim().slice(0, 100) : "";
  await invoke("task_begin", { id });
  useTaskStore.setState(s => ({ tasks: [{ id, tabId, background, kind: spec[0], label: `${spec[1]}${request.table ? ` · ${request.table}` : request.database ? ` · ${request.database}` : ""}` + queryLabel, sessionIds, startedAt: Date.now(), status: "running" }, ...s.tasks.filter(isTaskActive), ...s.tasks.filter(t => !isTaskActive(t) && isBackgroundTask(t)).slice(0, 99)] }));
  let polling = false;
  const poll = async () => {
    if (polling) return;
    polling = true;
    try { const progress = await invoke<TaskProgress | null>("task_progress", { id }); if (progress && useTaskStore.getState().tasks.some(t => t.id === id && isTaskActive(t))) updateTask(id, { progress }); }
    catch { /* 原操作的结果仍由调用返回，轮询失败不伪装成操作失败。 */ }
    finally { polling = false; }
  };
  const timer = window.setInterval(() => void poll(), 500);
  try {
    const value = await invoke<T>(command, { ...args, taskId: id });
    const summary = describeResult(value);
    updateTask(id, { ...summary, status: summary.error ? "error" : (value as {cancelled?:boolean})?.cancelled ? "cancelled" : "success", endedAt: Date.now() });
    return value;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    updateTask(id, { status: code === "E_CANCELLED" ? "cancelled" : "error", error: errorText(error), endedAt: Date.now() });
    if (code !== "E_CANCELLED" && code !== "E_DANGEROUS") connectionBridge.onFailure?.(sessionIds);
    throw error;
  } finally {
    window.clearInterval(timer);
    // 最后一次读取保留已提交数量与回滚目录，即使操作被取消或失败。
    try { const progress = await invoke<TaskProgress | null>("task_progress", { id }); if (progress) updateTask(id, { progress }); } catch { /* 保留最后一次成功的进度 */ }
    await invoke("task_release", { id }).catch(() => undefined);
    if (!background) useTaskStore.setState(s => ({ tasks: s.tasks.filter(t => t.id !== id) }));
  }
}
