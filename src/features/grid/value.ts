import { tr } from "../../i18n";
import type { CanonicalType, ColumnMeta, DbValue } from "../../ipc/types";
import { numericValue } from "./numericValue";

export function quoteIdent(engine: string, name: string): string {
  if (engine === "mysql") return `\`${name.replace(/`/g, "``")}\``;
  return `"${name.replace(/"/g, '""')}"`;
}

export function qualifiedTableSql(
  engine: string,
  database: string,
  schema: string | null | undefined,
  table: string,
): string {
  if (engine === "mysql") {
    return `${quoteIdent(engine, database)}.${quoteIdent(engine, table)}`;
  }
  if (engine === "postgres") {
    return `${quoteIdent(engine, schema ?? "public")}.${quoteIdent(engine, table)}`;
  }
  if (engine === "dameng") {
    return `${quoteIdent(engine, schema || database)}.${quoteIdent(engine, table)}`;
  }
  return quoteIdent(engine, table);
}

export function pgVectorType(engine: string | undefined, column: ColumnMeta) {
  if (engine !== 'postgres') return null;
  const raw = column.rawType.trim();
  // format_type returns a quoted schema when it contains punctuation.
  return /^(?:(?:"(?:[^"\0]|"")+"|[\p{L}_][\p{L}\p{N}_$]*)\.)?(?:vector|halfvec|sparsevec|"vector"|"halfvec"|"sparsevec")(?:\(\d+\))?(?:\[\])?$/u.test(raw) ? raw : null;
}

const PREVIEW_CHARS = 1024;
const PREVIEW_BYTES = 256;
/** 多取 1 个字符，确保后端能识别「确实被截断」并标记为只读 */
const PREVIEW_CHARS_FETCH = PREVIEW_CHARS + 1;

function isLargeColumn(column: ColumnMeta): boolean {
  const kind = column.canonical.kind;
  if (kind === "json" || kind === "binary") return true;
  if (kind === "string") {
    const len = column.canonical.len;
    return len === null || len === undefined || len > PREVIEW_CHARS;
  }
  return false;
}

function previewExpression(engine: string, column: ColumnMeta): string {
  const ident = quoteIdent(engine, column.name);
  const alias = quoteIdent(engine, column.name);
  if (engine === "mysql") {
    return `LEFT(${ident}, ${PREVIEW_CHARS_FETCH}) AS ${alias}`;
  }
  if (engine === "dameng" && column.canonical.kind === "binary") {
    // DM SUBSTR(BLOB) converts to text; DBMS_LOB.SUBSTR retains raw bytes.
    return `DBMS_LOB.SUBSTR(${ident}, ${PREVIEW_BYTES + 1}, 1) AS ${alias}`;
  }
  if (engine === "postgres") {
    if (column.canonical.kind === "binary") {
      return `substring(${ident} from 1 for ${PREVIEW_BYTES + 1}) AS ${alias}`;
    }
    if (column.canonical.kind === "json") {
      return `LEFT(${ident}::text, ${PREVIEW_CHARS_FETCH}) AS ${alias}`;
    }
    return `LEFT(${ident}, ${PREVIEW_CHARS_FETCH}) AS ${alias}`;
  }
  if (engine === "sqlite" && column.canonical.kind === "binary") {
    // SQLite substr(X'', ...) returns NULL: preserve an actual zero-length BLOB.
    return `CASE WHEN typeof(${ident}) = 'blob' AND length(${ident}) = 0 THEN zeroblob(0) ELSE substr(${ident}, 1, ${PREVIEW_CHARS_FETCH}) END AS ${alias}`;
  }
  return `substr(${ident}, 1, ${PREVIEW_CHARS_FETCH}) AS ${alias}`;
}

/** 表数据浏览专用 SELECT：对超长字段在服务端截断，避免传输/渲染超大值 */
export function buildTableSelect(
  engine: string,
  database: string,
  schema: string | null | undefined,
  table: string,
  columns: ColumnMeta[],
): string {
  const selectList = columns
    .map((column) =>
      isLargeColumn(column) ? previewExpression(engine, column) : quoteIdent(engine, column.name),
    )
    .join(", ");
  return `SELECT ${selectList} FROM ${qualifiedTableSql(engine, database, schema, table)}`;
}

export function parseCell(column: ColumnMeta, text: string): DbValue {
  if (text === "") return ["null", null];
  return parseColumnValue(column, text);
}

export function binaryValue(text: string): DbValue {
  if (!/^0x(?:[\da-f]{2})*$/i.test(text)) throw Error(tr("二进制值须为 0x 开头的完整十六进制字节"));
  return ["bytes", text];
}

/** 列类型解析；详情和类型化粘贴的空字符串不会自动变成 NULL。 */
export function parseColumnValue(column: ColumnMeta, text: string): DbValue {
  const canonical: CanonicalType = column.canonical;
  const numeric = numericValue(canonical, text, column);
  if (numeric) return numeric;
  switch (canonical.kind) {
    case "date":
      return ["date", text];
    case "time":
      return ["time", text];
    case "dateTime":
      return ["datetime", text];
    case "json":
      JSON.parse(text);
      return ["json", text];
    case "uuid":
      return ["uuid", text];
    case "binary":
      return binaryValue(text);
    default:
      return ["text", text];
  }
}
