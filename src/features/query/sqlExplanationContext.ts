import { tr } from "../../i18n";
import type { Engine, TableMeta, TableRef } from "../../ipc/types";
import { sqlTokens, type SqlToken } from "./sqlText";

interface Reference {
  name: string;
  qualifier?: string;
  catalog?: string;
}

function identifier(token: SqlToken | undefined, engine: Engine): string | undefined {
  if (token?.kind === "word") {
    if (engine === "postgres") return token.text.toLowerCase();
    if (engine === "dameng") return token.text.toUpperCase();
    return token.text;
  }
  if (token?.kind !== "quoted" || !/^[["`]/.test(token.text)) return;
  const closer = token.text[0] === "[" ? "]" : token.text[0];
  return token.text.slice(1, -1).split(closer.repeat(2)).join(closer);
}

export function explanationReferences(sql: string, engine: Engine): Reference[] {
  const tokens = sqlTokens(sql, engine).filter(token => token.kind !== "space" && token.kind !== "comment");
  if (!tokens.length) throw Error(tr("请选择要解释的 SQL 语句。"));
  const word = (i: number) => tokens[i]?.kind === "word" ? tokens[i].text.toUpperCase() : "";
  const symbol = (i: number, text: string) => tokens[i]?.kind === "symbol" && tokens[i].text === text;
  const ends = new Map<number, number>();
  const parens: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (symbol(i, "(")) {
      parens.push(i);
      if (parens.length > 160) throw Error(tr("SQL 嵌套过深，请分段解释。"));
    }
    if (symbol(i, ")")) {
      const start = parens.pop();
      if (start === undefined) throw Error(tr("SQL 括号不完整，请重新选择语句。"));
      ends.set(start, i);
    }
  }
  if (parens.length) throw Error(tr("SQL 括号不完整，请重新选择语句。"));

  const references = new Map<string, Reference>();
  const statementKinds = new Set(["SELECT", "UPDATE", "INSERT", "DELETE", "REPLACE", "MERGE", "VALUES", "TABLE"]);
  const sourceEnd = new Set(["WHERE", "GROUP", "ORDER", "HAVING", "LIMIT", "OFFSET", "FETCH", "UNION", "EXCEPT",
    "INTERSECT", "RETURNING", "INTO", "SET", "WINDOW", "QUALIFY", "FOR", "CONNECT", "START", "MODEL"]);
  const cteKey = (name: string) => engine === "postgres" || engine === "dameng" ? name : name.toLowerCase();

  function scan(start: number, end: number, inherited: ReadonlySet<string>, depth: number, root = false) {
    if (depth > 160) throw Error(tr("SQL 嵌套过深，请分段解释。"));
    const ctes = new Set(inherited);
    let first = start;
    if (word(first) === "WITH") {
      first++;
      const recursive = word(first) === "RECURSIVE";
      if (recursive) first++;
      const definitions: { name: string; start: number; end: number }[] = [];
      for (;;) {
        const name = identifier(tokens[first++], engine);
        if (symbol(first, "(")) first = ends.get(first)! + 1;
        if (!name || word(first++) !== "AS") throw Error(tr("无法识别公共表表达式，请检查 SQL。"));
        if (word(first) === "NOT") first++;
        if (word(first) === "MATERIALIZED") first++;
        const close = ends.get(first);
        if (close === undefined) throw Error(tr("无法识别公共表表达式，请检查 SQL。"));
        definitions.push({ name: cteKey(name), start: first + 1, end: close });
        first = close + 1;
        if (!symbol(first, ",")) break;
        first++;
      }
      if (recursive) for (const definition of definitions) ctes.add(definition.name);
      for (const definition of definitions) {
        scan(definition.start, definition.end, ctes, depth + 1, true);
        ctes.add(definition.name);
      }
    }

    const kind = word(first);
    const statement = statementKinds.has(kind) || root && symbol(first, "(");
    if (root && first < end && !statement && !symbol(first, "(")) {
      throw Error(tr("暂时无法完整识别此类 SQL 的表引用，请选中查询或数据操作语句。"));
    }

    const source = (at: number, writeTarget = false): number => {
      if (word(at) === "ONLY" || word(at) === "LATERAL") at++;
      if (symbol(at, "(")) {
        if (writeTarget && word(at + 1) !== "SELECT") throw Error(tr("无法识别写入目标，请使用限定表名。"));
        const close = ends.get(at)!;
        // 括号里的子查询另行扫描。SQL 同时允许将连接表表达式包在括号中。
        if (statementKinds.has(word(at + 1)) || word(at + 1) === "WITH") {
          scan(at + 1, close, ctes, depth + 1, true);
        } else {
          const last = source(at + 1);
          for (let i = last + 1; i < close; i++) {
            if (word(i) === "JOIN" || symbol(i, ",")) i = source(i + 1);
            else if (symbol(i, "(")) {
              scan(i + 1, ends.get(i)!, ctes, depth + 1);
              i = ends.get(i)!;
            }
          }
        }
        return close;
      }
      const parts: string[] = [];
      for (;;) {
        const name = identifier(tokens[at], engine);
        if (name === undefined) throw Error(tr("无法识别 SQL 中的表名，请检查选区或使用限定表名。"));
        parts.push(name);
        if (!symbol(at + 1, ".")) break;
        at += 2;
      }
      if (parts.length > 3 || (symbol(at + 1, "(") && !writeTarget)) {
        throw Error(tr("无法读取此表表达式的完整结构：") + parts.join("."));
      }
      const [name, qualifier, catalog] = parts.reverse();
      if (writeTarget || qualifier || !ctes.has(cteKey(name))) {
        references.set(JSON.stringify(parts), { name, qualifier, catalog });
      }
      return at;
    };

    let inSources = false;
    if (kind === "UPDATE" || kind === "TABLE") {
      let target = first + 1;
      while (["LOW_PRIORITY", "IGNORE", "OR", "ROLLBACK", "ABORT", "REPLACE", "FAIL"].includes(word(target))) target++;
      first = source(target);
      inSources = kind === "UPDATE";
    } else if ((kind === "INSERT" || kind === "REPLACE") && word(first + 1) !== "INTO") {
      let target = first + 1;
      while (["LOW_PRIORITY", "HIGH_PRIORITY", "DELAYED", "IGNORE", "OR", "ROLLBACK", "ABORT", "REPLACE", "FAIL"].includes(word(target))) target++;
      if (word(target) !== "INTO") first = source(target, true);
    }
    for (let i = first; i < end; i++) {
      if (symbol(i, ";")) {
        scan(i + 1, end, inherited, depth + 1, root);
        break;
      }
      if (symbol(i, "(")) {
        scan(i + 1, ends.get(i)!, ctes, depth + 1);
        i = ends.get(i)!;
        continue;
      }
      if (!statement) continue;
      const keyword = word(i);
      if (sourceEnd.has(keyword)) inSources = false;
      if (keyword === "INTO" && ["INSERT", "REPLACE", "MERGE"].includes(kind)) {
        i = source(i + 1, true);
      } else if (keyword === "FROM" || keyword === "JOIN" ||
        (keyword === "USING" && ["DELETE", "MERGE"].includes(kind) && !symbol(i + 1, "(")) ||
        (inSources && symbol(i, ","))) {
        i = source(i + 1);
        inSources = true;
      }
    }
  }

  scan(0, tokens.length, new Set(), 0, true);
  return [...references.values()];
}

interface Catalog {
  list(database: string): Promise<TableRef[]>;
  detail(database: string, table: string, schema?: string | null): Promise<TableMeta>;
}

export async function explanationContext(sql: string, engine: Engine, database: string, catalog: Catalog) {
  const references = explanationReferences(sql, engine);
  const lists = new Map<string, TableRef[]>();
  const tables: { database: string; meta: TableMeta }[] = [];
  const loaded = new Set<string>();
  for (const ref of references) {
    const reference = [ref.catalog, ref.qualifier, ref.name].filter(Boolean).join(".");
    const target = ["mysql", "dameng"].includes(engine) ? ref.qualifier ?? database : database;
    if (!target || (ref.catalog && (engine !== "postgres" || ref.catalog !== database)) ||
      (engine === "sqlite" && ref.qualifier && ref.qualifier.toLowerCase() !== "main")) {
      throw Error(tr("无法确定引用表所在的数据库：") + reference);
    }
    try {
      const list = lists.get(target) ?? await catalog.list(target);
      lists.set(target, list);
      const match = (actual: string, name: string) =>
        engine === "sqlite" || engine === "mysql" ? actual.toLowerCase() === name.toLowerCase() : actual === name;
      const candidates = list.filter(table => match(table.name, ref.name) &&
        (engine !== "postgres" || !ref.qualifier || table.schema === ref.qualifier));
      const table = candidates.length === 1 ? candidates[0] : undefined;
      if (!table) {
        throw Error(candidates.length ? tr("匹配到多个对象，请用库名或模式名限定") : tr("未找到对象，或当前账号无法读取"));
      }
      const key = JSON.stringify([target, table.schema, table.name]);
      if (loaded.has(key)) continue;
      const meta = await catalog.detail(target, table.name, table.schema);
      if (!meta.columns.length) throw Error(tr("字段定义为空"));
      loaded.add(key);
      tables.push({ database: target, meta });
    } catch (error) {
      const detail = (error as { message?: string })?.message ?? String(error);
      throw Error(tr("无法读取 ") + reference + tr(" 的完整结构：") + detail);
    }
  }
  return tables.map(({ database, meta }) => ({
    database, schema: meta.schema ?? null, name: meta.name, kind: meta.kind, comment: meta.comment ?? null,
    columns: meta.columns, primaryKey: meta.primaryKey, indexes: meta.indexes, foreignKeys: meta.foreignKeys,
  }));
}
