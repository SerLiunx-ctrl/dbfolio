import { tr } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Spinner } from "@fluentui/react-components";
import { invoke } from "@tauri-apps/api/core";
import { api, normalizeError } from "../../ipc";
import type { SessionRecord } from "../../ipc/types";
import { generationApi } from "../generation/model";
import { askQuery, type Candidate } from "./queryAi";
import { explanationContext } from "./sqlExplanationContext";
import "./query-ai.css";

interface Props {
  sql: string;
  session: SessionRecord;
  database: string;
  tabId: string;
  onClose: () => void;
}

export function AiSqlExplanation({ sql, session, database, tabId, onClose }: Props) {
  const [draft, setDraft] = useState<{
    provider: { id: string; name: string; model: string };
    context: Awaited<ReturnType<typeof explanationContext>>;
  }>();
  const [result, setResult] = useState<Candidate>();
  const [error, setError] = useState("");
  const [preparing, setPreparing] = useState(true);
  const [sending, setSending] = useState(false);
  const alive = useRef(false);
  const sendLock = useRef(false);
  const { id: sessionId, engine } = session;

  useEffect(() => {
    let cancelled = false;
    alive.current = true;
    void (async () => {
      try {
        if (engine !== "dameng") await invoke("query_validate_sql", { sessionId, sql });
        else if (new TextEncoder().encode(sql).length > 64000) throw Error(tr("SQL 超过 64000 字节，请分段解释。"));
        if (cancelled) return;
        const providers = await generationApi.providers();
        const provider = providers.find(item => item.isDefault) ?? providers[0];
        if (!provider?.model) throw Error(tr("请先在首选项中配置默认 AI 服务和模型。"));
        const context = await explanationContext(sql, engine, database, {
          list: target => api.listTables(sessionId, target),
          detail: (target, name, schema) => api.tableDetail(sessionId, target, name, schema),
        });
        if (cancelled) return;
        if (new TextEncoder().encode(JSON.stringify(context)).length > 2 * 1024 * 1024) {
          throw Error(tr("结构上下文超过 2 MiB，请分段解释。"));
        }
        setDraft({ provider, context });
      } catch (cause) {
        if (!cancelled) setError(normalizeError(cause).message);
      } finally {
        if (!cancelled) setPreparing(false);
      }
    })();
    return () => { cancelled = true; alive.current = false; };
  }, [sessionId, engine, database, sql]);

  async function send() {
    if (!draft || sendLock.current) return;
    sendLock.current = true;
    setSending(true);
    setError("");
    try {
      const answer = await askQuery({
        sessionId, database, providerId: draft.provider.id, model: draft.provider.model,
        mode: "explain", prompt: tr("结合完整表结构，解释 SQL 的结果、字段和可能的业务含义。"),
        context: draft.context, sql, error: "", history: [], stream: false,
      }, () => {}, tabId);
      if (alive.current) setResult(answer.candidate);
    } catch (cause) {
      if (alive.current) setError(normalizeError(cause).message);
    } finally {
      sendLock.current = false;
      if (alive.current) setSending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(_, data) => { if (!data.open) onClose(); }}>
      <DialogSurface style={{ width: "min(760px, 94vw)", maxWidth: "94vw" }}>
        <DialogBody>
          <DialogTitle>{tr("AI 解释 SQL")}</DialogTitle>
          <DialogContent className="dw-sql-explanation">
            {preparing && <Spinner size="tiny" label={tr("正在识别 SQL 并读取引用表结构…")} />}
            {draft && (
              <p>{tr("AI 服务 ")}{draft.provider.name} · {draft.provider.model} · {tr("{0} 个引用对象", draft.context.length)}</p>
            )}
            {draft && !result && <p>{tr("发送下方 SQL 和引用对象的表结构，不读取数据行。")}</p>}
            <details open={result ? undefined : true}>
              <summary>{tr("发送的 SQL")}</summary>
              <pre>{sql}</pre>
            </details>
            {draft && draft.context.length > 0 && (
              <details>
                <summary>{tr("表结构与完整字段（{0} 个对象）", draft.context.length)}</summary>
                <pre>{JSON.stringify(draft.context, null, 2)}</pre>
              </details>
            )}
            {sending && <Spinner size="tiny" label={tr("正在分析 SQL…")} />}
            {error && (
              <div role="alert" className="dw-ai-error">
                {error}
                {/配置默认 AI|default AI/i.test(error) && <Button size="small" onClick={() => {
                  onClose();
                  window.dispatchEvent(new CustomEvent("dw:settings", { detail: { category: "ai" } }));
                }}>{tr("打开首选项")}</Button>}
              </div>
            )}
            {result && (
              <section aria-label={tr("SQL 解释结果")}>
                <h3>{tr("解释")}</h3>
                <div className="dw-sql-explanation-text">{result.explanation}</div>
                {result.assumptions.length > 0 && (
                  <><h3>{tr("待确认的业务含义")}</h3><ul>
                    {result.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}
                  </ul></>
                )}
              </section>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{tr("关闭")}</Button>
            {!result && <Button appearance="primary" disabled={!draft || sending} onClick={() => void send()}>
              {error && draft ? tr("重新发送") : tr("发送并解释")}
            </Button>}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
