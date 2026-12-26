import { tr } from "../../i18n";
import {useSessionStore} from "../../stores/useSessionStore";
import {useSessionReadOnly} from "../../stores/useSessionReadOnly";
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  Option,
  Select,
  Spinner,
  Switch,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { useEffect, useState } from "react";
import { useNotify } from "../../app/toast";
import { api } from "../../ipc";
import type { ColumnMeta, DdlSpec, IndexMeta, PgVectorIndexChoice } from "../../ipc/types";

const metricNames: Record<string, string> = {
  l2: tr("欧氏距离"), l1: tr("曼哈顿距离"), ip: tr("内积"), cosine: tr("余弦距离"),
  hamming: tr("汉明距离"), jaccard: tr("Jaccard 距离"),
};

function metricLabel(choice: PgVectorIndexChoice) {
  const parts = choice.opclass.split("_");
  const metric = parts[parts.length - 2];
  return metricNames[metric] ? `${metricNames[metric]} · ${choice.opclass}` : choice.opclass;
}

const useStyles = makeStyles({
  form: {
    display: "flex",
    flexDirection: "column",
    gap: "var(--dw-form-gap)",
    paddingTop: "4px",
  },
  sqlList: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    maxHeight: "240px",
    overflow: "auto",
    marginTop: "8px",
  },
  sql: {
    margin: 0,
    padding: "10px 12px",
    borderRadius: "6px",
    backgroundColor: tokens.colorNeutralBackground3,
    fontSize: tokens.fontSizeBase200,
    fontFamily: '"Cascadia Mono", Consolas, monospace',
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    userSelect: "text",
  },
});

interface Props {
  open: boolean;
  sessionId: string;
  database: string;
  schema?: string | null;
  table: string;
  columns: ColumnMeta[];
  initial?: IndexMeta;
  selectedColumns?: string[];
  onClose: () => void;
  onDone: () => void;
}

export function IndexDialog({
  open,
  sessionId,
  database,
  schema,
  table,
  columns,
  initial,
  selectedColumns,
  onClose,
  onDone,
}: Props) {
  const readOnly=useSessionReadOnly(sessionId);
  const engine=useSessionStore(s=>s.sessions.find(v=>v.id===sessionId)?.engine);
  const styles = useStyles();
  const notify = useNotify();
  const [name, setName] = useState("");
  const [unique, setUnique] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [step, setStep] = useState<"form" | "preview">("form");
  const [statements, setStatements] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<PgVectorIndexChoice[]>([]);
  const [choiceError, setChoiceError] = useState("");
  const [method, setMethod] = useState<"btree" | PgVectorIndexChoice["method"]>("btree");
  const [vectorColumn, setVectorColumn] = useState("");
  const [operator, setOperator] = useState("");
  const [m, setM] = useState("16");
  const [ef, setEf] = useState("64");
  const [lists, setLists] = useState("100");

  useEffect(() => {
    let current = true;
    setChoices([]);
    setChoiceError("");
    setMethod("btree");
    setVectorColumn("");
    setOperator("");
    setM("16");
    setEf("64");
    setLists("100");
    if (open && !initial && engine === "postgres") {
      api.pgVectorIndexChoices(sessionId, database, schema ?? null, table)
        .then(items => { if (current) setChoices(items); })
        .catch(error => { if (current) setChoiceError(String(error)); });
    }
    return () => { current = false; };
  }, [open, engine, sessionId, database, schema, table, initial]);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? (selectedColumns?.length ? "idx_"+table+"_"+selectedColumns.join("_") : ""));
    setUnique(initial?.unique ?? false);
    setSelected(selectedColumns ?? initial?.columns.map((column) => column.name) ?? []);
    setStep("form");
    setStatements([]);
  }, [open, initial, selectedColumns]);

  const isEdit = Boolean(initial);

  const methodChoices = choices.filter(choice => choice.method === method);
  const vectorColumns = [...new Set(methodChoices.map(choice => choice.column))];
  const currentColumn = [vectorColumn, selected[0]].find(column => vectorColumns.includes(column)) ?? vectorColumns[0];
  const operators = methodChoices.filter(choice => choice.column === currentColumn);
  const choice = operators.find(item => item.opclass === operator) ?? operators[0];
  const validNumber = (value: string, min: number, max: number) =>
    /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
  const paramsValid = method === "hnsw"
    ? validNumber(m, 2, 100) && validNumber(ef, 4, 1000) && Number(ef) >= 2 * Number(m)
    : validNumber(lists, 1, 32768);
  const spec: DdlSpec = method !== "btree" && choice
    ? {
        type: "createVectorIndex", schema: schema ?? null, table, name: name.trim(), choice,
        parameters: method === "hnsw" ? {method, m: Number(m), efConstruction: Number(ef)} : {method, lists: Number(lists)},
      }
    : isEdit
    ? {
        type: "replaceIndex",
        schema: schema ?? null,
        table,
        name: name.trim(),
        oldName: initial?.name ?? "",
        columns: selected.map((column) => ({
          name: column,
          desc:
            initial?.columns.find((item) => item.name === column)?.desc ?? false,
        })),
        unique,
      }
    : {
        type: "createIndex",
        schema: schema ?? null,
        table,
        name: name.trim(),
        columns: selected.map((column) => ({ name: column, desc: false })),
        unique,
      };

  const canNext = name.trim().length > 0 && (method === "btree" ? selected.length > 0 : Boolean(choice) && paramsValid);

  const goPreview = async () => {
    setBusy(true);
    try {
      setStatements(await api.ddlPreview(sessionId, database, spec));
      setStep("preview");
    } catch (error) {
      notify.error(error, tr("生成预览失败"));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if(readOnly)return;
    setBusy(true);
    try {
      await api.ddlApply(sessionId, database, spec);
      notify.success(isEdit ? tr("索引已更新") : tr("索引已创建"), name.trim());
      onDone();
      onClose();
    } catch (error) {
      notify.error(error, isEdit ? tr("更新索引失败") : tr("创建索引失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(_, data) => {
        if (!data.open) onClose();
      }}
    >
      <DialogSurface style={{ maxWidth: "520px" }}>
        <DialogBody>
          <DialogTitle>{isEdit ? tr("编辑索引") : tr("新建索引")} · {table}</DialogTitle>
          <DialogContent>
            {step === "form" ? (
              <div className={styles.form}>
                <Field label={tr("索引名")} required>
                  <Input
                    value={name}
                    placeholder={tr("例如：idx_table_column")}
                    onChange={(_, data) => setName(data.value)}
                  />
                </Field>
                {choiceError && <div role="status">{tr("读取向量索引选项失败：")}{choiceError}</div>}
                {choices.length > 0 && <Field label={tr("索引方法")}>
                  <Select value={method} onChange={(_, data) => setMethod(data.value as typeof method)}>
                    <option value="btree">B-tree</option>
                    {[...new Set(choices.map(item => item.method))].map(value =>
                      <option key={value} value={value}>{value === "hnsw" ? "HNSW" : "IVFFlat"}</option>)}
                  </Select>
                </Field>}
                {method !== "btree" ? <>
                  <Field label={tr("索引列")} required>
                    <Select value={currentColumn ?? ""} onChange={(_, data) => setVectorColumn(data.value)}>
                      {vectorColumns.map(column => <option key={column} value={column}>{column}</option>)}
                    </Select>
                  </Field>
                  <Field label={tr("距离度量（操作符类）")} required>
                    <Select value={choice?.opclass ?? ""} onChange={(_, data) => setOperator(data.value)}>
                      {operators.map(item => <option key={item.opclass} value={item.opclass}>{metricLabel(item)}</option>)}
                    </Select>
                  </Field>
                  {method === "hnsw" ? <>
                    <Field label={tr("每层最大连接数 m（2–100）")}>
                      <Input type="number" min={2} max={100} value={m} onChange={(_, data) => setM(data.value)} />
                    </Field>
                    <Field label={tr("构建候选数 ef_construction（4–1000，至少为 m 的两倍）")}>
                      <Input type="number" min={4} max={1000} value={ef} onChange={(_, data) => setEf(data.value)} />
                    </Field>
                  </> : <Field label={tr("倒排列表数 lists（1–32768）")}>
                    <Input type="number" min={1} max={32768} value={lists} onChange={(_, data) => setLists(data.value)} />
                  </Field>}
                </> : <><Field label={tr("列（可多选，按选择顺序）")} required>
                  <Dropdown
                    multiselect
                    selectedOptions={selected}
                    value={selected.length > 0 ? selected.join(", ") : tr("选择列")}
                    onOptionSelect={(_, data) => setSelected(data.selectedOptions)}
                  >
                    {columns.map((column) => (
                      <Option key={column.name} value={column.name}>
                        {column.name}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                <Switch
                  label={tr("唯一索引")}
                  checked={unique}
                  onChange={(_, data) => setUnique(data.checked)}
                /></>}
              </div>
            ) : (
              <div className={styles.sqlList}>{engine==="dameng"&&<span>{tr("达梦 DDL 可能隐式提交；失败后请刷新核对已执行结果。")}</span>}
                {statements.map((statement, index) => (
                  <pre key={index} className={styles.sql}>
                    {statement}
                  </pre>
                ))}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            {step === "form" ? (
              <>
                <Button appearance="secondary" onClick={onClose}>{tr("取消")}</Button>
                <Button
                  appearance="primary"
                  disabled={!canNext || busy}
                  icon={busy ? <Spinner size="tiny" /> : undefined}
                  onClick={() => void goPreview()}
                >{tr("下一步：预览 SQL")}</Button>
              </>
            ) : (
              <>
                <Button appearance="secondary" onClick={() => setStep("form")} disabled={busy}>{tr("上一步")}</Button>
                <Button
                  appearance="primary"
                  disabled={readOnly || busy}
                  title={readOnly?tr("只读会话不能修改结构"):undefined}
                  icon={busy ? <Spinner size="tiny" /> : undefined}
                  onClick={() => void apply()}
                >{tr("执行")}</Button>
              </>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
