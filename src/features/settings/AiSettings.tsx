import { tr } from "../../i18n";
import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Spinner } from '@fluentui/react-components';
import { AddRegular, ArrowSyncRegular, CheckmarkRegular, DeleteRegular, EditRegular, PlugConnectedRegular, SaveRegular } from '@fluentui/react-icons';
import { InfoHint } from '../../common/InfoHint';
import { credentialStoreName } from '../../app/credentialStore';
import { generationApi, type Provider } from '../generation/model';
import { errorText } from '../../stores/useTaskStore';
import '../generation/generation.css';
import './ai-settings.css';

const efforts = [['none', tr("关闭")], ['minimal', tr("最低")], ['low', tr("低")], ['medium', tr("中")], ['high', tr("高")], ['xhigh', tr("极高")], ['max', tr("最高")]] as const;
const fresh = (): Provider => ({ id: crypto.randomUUID(), name: '', baseUrl: '', model: '', outputFormat: 'json', tokenParameter: 'max_tokens', timeoutSeconds: 60, maxTokens: 4096, reasoningEffort: null, temperature: null, topP: null, isDefault: false, hasKey: false });
const effortLabel = (p: Provider) => efforts.find(([value]) => value === p.reasoningEffort)?.[1] ?? tr("服务默认");

function serviceOrigin(address: string) {
  try {
    const url = new URL(address.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

export function AiSettings() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [draft, setDraft] = useState<Provider | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelState, setModelState] = useState<'idle' | 'ready' | 'fallback'>('idle');
  const [modelError, setModelError] = useState('');
  const [modelLoading, setModelLoading] = useState(false);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [dirty, setDirty] = useState(false), [discarding, setDiscarding] = useState(false);
  const [removing, setRemoving] = useState<Provider | null>(null);
  const [search, setSearch] = useState('');
  const lock = useRef(false), mounted = useRef(true);
  const modelRevision = useRef(0);
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    try { await work(); } catch (e) { if (mounted.current) setError(errorText(e)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  useEffect(() => { mounted.current = true; void run(async () => { const list = await generationApi.providers(); if (mounted.current) setProviders(list); }); return () => { mounted.current = false; }; }, []);
  const patch = (value: Partial<Provider>) => { setDraft(current => current ? { ...current, ...value } : current); setDirty(true); };
  const resetModels = () => { modelRevision.current++; setModelLoading(false); setModels([]); setModelState('idle'); setModelError(''); };
  const loadModels = async (provider: Provider, apiKey: string | null) => {
    const revision = ++modelRevision.current;
    setModelError(''); setModelLoading(true);
    try {
      // Listing only needs connection details, not a model or edited generation parameters.
      const list = await generationApi.models({ ...fresh(), id: provider.id, name: provider.name.trim() || tr("新模型配置"), baseUrl: provider.baseUrl.trim() }, apiKey);
      if (!mounted.current || revision !== modelRevision.current) return;
      setModels(list); setModelState(list.length ? 'ready' : 'fallback');
      if (!list.length) setModelError(tr("服务返回空模型列表，请手动填写模型 ID。"));
      else if (!provider.model && list.length === 1) {
        setDraft(current => current && !current.model ? { ...current, model: list[0] } : current);
        setDirty(true);
      }
    } catch (e) { if (mounted.current && revision === modelRevision.current) { setModels([]); setModelState('fallback'); setModelError(tr("获取模型列表失败，可手动填写模型 ID。{0}", errorText(e))); } }
    finally { if (mounted.current && revision === modelRevision.current) setModelLoading(false); }
  };
  const openEditor = (provider: Provider) => {
    setDraft({ ...provider }); setEditorOpen(true); setKey(null); setDirty(false); resetModels(); setError(''); setMessage('');
  };
  // Keep the last form during the close animation so its size and title stay stable.
  const closeEditor = () => { modelRevision.current++; setModelLoading(false); setEditorOpen(false); setKey(null); setDirty(false); setDiscarding(false); setError(''); };
  const requestClose = () => { if (!busy) { if (dirty) setDiscarding(true); else closeEditor(); } };
  const saved = providers.find(p => p.id === draft?.id);
  const origin = draft ? serviceOrigin(draft.baseUrl) : null;
  // A saved key belongs to the original service. Changing its origin requires a new key.
  const canReuseKey = !!saved?.hasKey && origin !== null && origin === serviceOrigin(saved.baseUrl);
  const requestKey = key ?? (saved?.hasKey && !canReuseKey ? '' : null);
  const valid = !!draft && !!draft.name.trim() && !!origin && !!draft.model.trim()
    && Number.isInteger(draft.maxTokens) && draft.maxTokens >= 128 && draft.maxTokens <= 128000
    && Number.isInteger(draft.timeoutSeconds) && draft.timeoutSeconds >= 5 && draft.timeoutSeconds <= 300
    && (draft.temperature == null || Number.isFinite(draft.temperature) && draft.temperature >= 0 && draft.temperature <= 2)
    && (draft.topP == null || Number.isFinite(draft.topP) && draft.topP >= 0 && draft.topP <= 1);
  const rows = providers.filter(p => `${p.name} ${p.model} ${p.baseUrl}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const status = <>{busy && <Spinner size="tiny" label={tr("处理中，可在任务中心取消网络请求")} />}{message && <p role="status">{message}</p>}{error && <p role="alert" className="gen-error">{error}</p>}</>;

  return <div className="dw-generation dw-ai-settings dw-ai-manager">
    <div className="dw-ai-list-heading"><h2>{tr("AI 服务")}</h2><InfoHint label={tr("AI 模型配置说明")}>{tr("每条配置对应一个模型，同一服务可配置多个模型及参数。兼容 OpenAI Chat Completions 接口，密钥仅保存在")}{credentialStoreName()}{tr("。")}</InfoHint><span className="gen-note">{providers.length}{tr(" / 20 个配置")}</span></div>
    <div className="gen-toolbar"><Button size="small" appearance="primary" icon={<AddRegular />} disabled={busy || providers.length >= 20} onClick={() => openEditor(fresh())}>{tr("新增模型")}</Button><Input size="small" aria-label={tr("搜索模型配置")} placeholder={tr("搜索名称、模型或地址")} value={search} onChange={(_, data) => setSearch(data.value)} /><Button size="small" icon={<ArrowSyncRegular />} disabled={busy} onClick={() => void run(async () => setProviders(await generationApi.providers()))}>{tr("刷新")}</Button></div>
    <div className="dw-ai-table-scroll"><table className="dw-ai-table" aria-label={tr("AI 模型配置")}><thead><tr><th>{tr("名称")}</th><th>{tr("模型 / 服务地址")}</th><th>{tr("参数")}</th><th>{tr("密钥")}</th><th>{tr("操作")}</th></tr></thead><tbody>
      {rows.map(p => <tr key={p.id}><td><strong>{p.name}</strong>{p.isDefault && <span className="dw-ai-default">{tr("默认")}</span>}</td><td><span className="dw-ai-model">{p.model}</span><small title={p.baseUrl}>{p.baseUrl}</small></td><td><span>{p.maxTokens.toLocaleString()} tokens · {p.timeoutSeconds}{tr(" 秒")}</span><small>{tr("思考：")}{effortLabel(p)} · {p.outputFormat === 'schema' ? 'JSON Schema' : p.outputFormat === 'json' ? 'JSON' : tr("文本")}</small></td><td>{p.hasKey ? tr("已保存") : tr("未设置")}</td><td><div className="dw-ai-row-actions"><Button size="small" icon={<EditRegular />} disabled={busy} onClick={() => openEditor(p)}>{tr("编辑")}</Button><Button size="small" icon={<PlugConnectedRegular />} disabled={busy} onClick={() => void run(async () => { await generationApi.test(p, null); setMessage(tr("「{0}」测试通过", p.name)); })}>{tr("测试")}</Button><Button size="small" icon={<CheckmarkRegular />} disabled={busy || p.isDefault} onClick={() => void run(async () => { setProviders(await generationApi.saveProvider({ ...p, isDefault: true }, null)); setMessage(tr("已将「{0}」设为默认", p.name)); })}>{tr("设为默认")}</Button><Button size="small" icon={<DeleteRegular />} disabled={busy} onClick={() => setRemoving(p)}>{tr("删除")}</Button></div></td></tr>)}
      {!rows.length && <tr><td colSpan={5} className="dw-ai-empty">{providers.length ? tr("没有匹配的模型配置") : tr("尚未配置模型，点击“新增模型”开始。")}</td></tr>}
    </tbody></table></div>
    {!editorOpen && status}
    <Dialog open={editorOpen} onOpenChange={(_, data) => { if (!data.open) requestClose(); }}><DialogSurface className="dw-ai-editor"><DialogBody><DialogTitle>{providers.some(p => p.id === draft?.id) ? tr("编辑模型配置") : tr("新增模型配置")}</DialogTitle><DialogContent className="dw-ai-editor-content">
      {draft && <fieldset disabled={busy} className="gen-form"><div className="dw-ai-fields">
        <Field label={tr("配置名称")} required><Input size="small" value={draft.name} placeholder={tr("例如：日常查询助手")} maxLength={120} onChange={(_, data) => patch({ name: data.value })} /></Field>
        <Field label={tr("服务地址")} required><Input size="small" value={draft.baseUrl} placeholder="https://example.com/v1" onChange={(_, data) => { patch({ baseUrl: data.value }); resetModels(); }} /></Field>
        <Field label={tr("API 密钥")} className="dw-ai-wide"><div className="dw-ai-key"><Input size="small" aria-label={tr("API 密钥")} type="password" autoComplete="new-password" value={key ?? ''} placeholder={canReuseKey ? tr("已保存，留空保持原密钥") : tr("本地无密钥服务可留空")} onChange={(_, data) => { setKey(data.value || null); setDirty(true); resetModels(); }} />{canReuseKey && key !== '' && <Button size="small" onClick={() => { setKey(''); setDirty(true); resetModels(); }}>{tr("移除密钥")}</Button>}</div>{saved?.hasKey && requestKey === '' && <span className="gen-note">{tr("保存后移除已保存的密钥")}</span>}</Field>
        <Field label={tr("模型 ID")} required className="dw-ai-wide"><div className="dw-ai-model-picker">{modelState !== 'ready'
          ? <Input size="small" aria-label={tr("手动填写模型 ID")} value={draft.model} maxLength={200} placeholder={modelState === 'fallback' ? tr("服务未提供模型列表，请填写模型 ID") : tr("手动填写模型 ID")} onChange={(_, data) => patch({ model: data.value })} />
          : <select aria-label={tr("模型 ID")} className="dw-native-select" value={draft.model} onChange={e => patch({ model: e.target.value })}><option value="" disabled>{tr("请选择模型")}</option>{draft.model && !models.includes(draft.model) && <option value={draft.model}>{draft.model}{tr("（当前配置）")}</option>}{models.map(model => <option key={model} value={model}>{model}</option>)}</select>}
          <Button size="small" icon={<ArrowSyncRegular />} disabled={modelLoading || !origin} onClick={() => void loadModels(draft, requestKey)}>{modelState === 'idle' ? tr("获取模型") : tr("重新获取")}</Button></div>{modelLoading && <Spinner size="tiny" label={tr("正在获取模型列表")} />}{modelError && <span role="status" className="gen-note">{modelError}</span>}</Field>
      </div>
      <h3>{tr("生成参数")}</h3><div className="dw-ai-fields">
        <Field label={tr("思考等级")}><select aria-label={tr("思考等级")} className="dw-native-select" value={draft.reasoningEffort ?? ''} onChange={e => patch({ reasoningEffort: (e.target.value || null) as Provider['reasoningEffort'] })}><option value="">{tr("服务默认")}</option>{efforts.map(([value, label]) => <option key={value} value={value}>{label}{tr("（")}{value}{tr("）")}</option>)}</select></Field>
        <Field label={tr("输出 token 上限（128–128000）")}><Input size="small" type="number" min={128} max={128000} step={1} value={String(draft.maxTokens)} onChange={(_, data) => patch({ maxTokens: Number(data.value) })} /></Field>
        <Field label={tr("输出格式")}><select aria-label={tr("输出格式")} className="dw-native-select" value={draft.outputFormat} onChange={e => patch({ outputFormat: e.target.value as Provider['outputFormat'] })}><option value="json">{tr("JSON 模式")}</option><option value="schema">JSON Schema</option><option value="text">{tr("普通文本")}</option></select></Field>
        <Field label={tr("输出上限参数")}><select aria-label={tr("输出上限参数")} className="dw-native-select" value={draft.tokenParameter} onChange={e => patch({ tokenParameter: e.target.value as Provider['tokenParameter'] })}><option value="max_tokens">max_tokens</option><option value="max_completion_tokens">max_completion_tokens</option></select></Field>
        <Field label={tr("温度（0–2）")}><Input size="small" type="number" min={0} max={2} step={0.1} placeholder={tr("服务默认")} value={draft.temperature == null ? '' : String(draft.temperature)} onChange={(_, data) => patch({ temperature: data.value === '' ? null : Number(data.value) })} /></Field>
        <Field label={tr("Top P（0–1）")}><Input size="small" type="number" min={0} max={1} step={0.1} placeholder={tr("服务默认")} value={draft.topP == null ? '' : String(draft.topP)} onChange={(_, data) => patch({ topP: data.value === '' ? null : Number(data.value) })} /></Field>
        <Field label={tr("超时（5–300 秒）")}><Input size="small" type="number" min={5} max={300} step={1} value={String(draft.timeoutSeconds)} onChange={(_, data) => patch({ timeoutSeconds: Number(data.value) })} /></Field>
        <Checkbox checked={draft.isDefault} label={tr("设为默认模型配置")} onChange={(_, data) => patch({ isDefault: !!data.checked })} />
      </div><p className="gen-note">{tr("参数支持范围和实际输出上限由模型决定。留空使用服务默认；温度和 Top P 建议只调整一项。测试可能计费。")}</p></fieldset>}
      {status}
    </DialogContent><DialogActions>{discarding ? <><span className="gen-note" role="alert">{tr("废弃未保存的配置？")}</span><Button size="small" onClick={() => setDiscarding(false)}>{tr("继续编辑")}</Button><Button size="small" appearance="primary" onClick={closeEditor}>{tr("废弃修改")}</Button></> : <><Button size="small" icon={<PlugConnectedRegular />} disabled={busy || !valid} onClick={() => draft && void run(async () => { const result = await generationApi.test(draft, requestKey); setMessage(tr("测试通过 · 输入 {0} / 输出 {1} tokens", result.usage.inputTokens ?? tr("未报告"), result.usage.outputTokens ?? tr("未报告"))); })}>{tr("测试")}</Button><Button size="small" disabled={busy} onClick={requestClose}>{dirty ? tr("废弃") : tr("取消")}</Button><Button size="small" appearance="primary" icon={<SaveRegular />} disabled={busy || !valid} onClick={() => draft && void run(async () => { const list = await generationApi.saveProvider(draft, requestKey); if (!mounted.current) return; setProviders(list); closeEditor(); setMessage(tr("模型配置已保存")); })}>{tr("保存")}</Button></>}</DialogActions></DialogBody></DialogSurface></Dialog>
    <Dialog open={!!removing} onOpenChange={(_, data) => { if (!busy && !data.open) setRemoving(null); }}><DialogSurface><DialogBody><DialogTitle>{tr("删除模型配置？")}</DialogTitle><DialogContent>{tr("删除「")}{removing?.name}{tr("」及其保存的密钥。已有模板保留。")}</DialogContent><DialogActions><Button size="small" disabled={busy} onClick={() => setRemoving(null)}>{tr("取消")}</Button><Button size="small" appearance="primary" disabled={busy} onClick={() => removing && void run(async () => { setProviders(await generationApi.removeProvider(removing.id)); setRemoving(null); setMessage(tr("模型配置已删除")); })}>{tr("删除")}</Button></DialogActions>{error && <p role="alert" className="gen-error">{error}</p>}</DialogBody></DialogSurface></Dialog>
  </div>;
}
