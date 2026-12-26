import { tr } from "../../i18n";
import { invoke } from "@tauri-apps/api/core";
import { api } from "../../ipc";
import { trackedInvoke } from "../../ipc/taskInvoke";
import type { ColumnMeta, DraftColumn, TableDraft } from "../../ipc/types";
import { newColumn, updateColumnDraft } from "../table/createTableDraft";

export const designEngines = { mysql: "MySQL", postgres: "PostgreSQL", sqlite: "SQLite" } as const;
export type DesignEngine = keyof typeof designEngines;

export interface DesignPlan {
  engine: DesignEngine;
  database: string;
  tables: TableDraft[];
  assumptions: string[];
  questions?: string[];
}

export interface DesignDocument {
  id: string;
  name: string;
  requirement: string;
  design: DesignPlan;
  savedAt: string | null;
  imported?: ImportBaseline;
}

export interface ImportBaseline {
  sessionId: string;
  design: DesignPlan;
  protectedTables: Record<string, string[]>;
  reservedNames: string[];
  warnings: string[];
}

export interface MigrationChange {
  kind: string;
  table: string;
  object: string | null;
  status: "ready" | "manual";
  description: string;
  before: string | null;
  after: string | null;
}

export interface MigrationPreview {
  changes: MigrationChange[];
  sql: string | null;
  statements: number;
}

export interface CandidateChange extends MigrationChange {
  id: string;
  dependsOn: string[];
}

export interface CandidateReview {
  changes: CandidateChange[];
}

export interface DesignPreview { sql: string; statements: number }
export interface DesignTrial { database: string; tables: string[]; foreignKeyCount: number }

const libraryKey = "database_design_plans_v1";
let queue: Promise<unknown> = Promise.resolve();

export function newDocument(): DesignDocument {
  return {
    id: crypto.randomUUID(), name: "", requirement: "", savedAt: null,
    design: { engine: "mysql", database: "new_database", tables: [], assumptions: [], questions: [] },
  };
}

export function importedDocument(imported: ImportBaseline): DesignDocument {
  return {
    ...newDocument(),
    name: tr("{0} 迁移方案", imported.design.database),
    design: normalizeDesign(structuredClone(imported.design)),
    imported,
  };
}

export function normalizeDesign(design: DesignPlan): DesignPlan {
  if (!design || !Object.prototype.hasOwnProperty.call(designEngines, design.engine) ||
      typeof design.database !== "string" || !Array.isArray(design.tables)) {
    throw Error(tr("数据库设计方案格式无效"));
  }
  const strings = (values: string[] | undefined) => Array.isArray(values) ? values.filter(value => typeof value === "string") : [];
  const baseline = newColumn(design.engine);
  return {
    ...design,
    assumptions: strings(design.assumptions),
    questions: strings(design.questions),
    tables: design.tables.map(table => {
      if (!table || typeof table.table !== "string" || !Array.isArray(table.columns) ||
          !Array.isArray(table.indexes) || !Array.isArray(table.foreignKeys) || !table.options ||
          table.columns.some(column => !column || typeof column.name !== "string" || typeof column.dataType !== "string") ||
          table.indexes.some(index => !index || typeof index.name !== "string" || !Array.isArray(index.columns) ||
            index.columns.some(column => !column || typeof column.name !== "string")) ||
          table.foreignKeys.some(key => !key || typeof key.name !== "string" || typeof key.refTable !== "string" ||
            !Array.isArray(key.columns) || !Array.isArray(key.refColumns))) {
        throw Error(tr("数据库设计的表结构格式无效"));
      }
      const ids = new Set<string>();
      const columns = table.columns.map(column => {
        const id = typeof column.id === "string" && column.id.length > 0 && !ids.has(column.id) ? column.id : crypto.randomUUID();
        ids.add(id);
        return { ...baseline, ...column, id };
      });
      return { ...table, columns };
    }),
  };
}

export async function readDesigns(): Promise<DesignDocument[]> {
  const raw = await api.settingsGet(libraryKey);
  if (raw === null) return [];
  const saved = JSON.parse(raw) as { version: number; items: DesignDocument[] };
  if (saved?.version !== 1 || !Array.isArray(saved.items)) throw Error(tr("已保存方案格式无效，原记录仍保留"));
  const ids = new Set<string>();
  return saved.items.map(item => {
    if (!item || typeof item.id !== "string" || ids.has(item.id) || typeof item.name !== "string" ||
        typeof item.requirement !== "string" || typeof item.savedAt !== "string") {
      throw Error(tr("已保存方案记录损坏，原记录仍保留"));
    }
    const design = normalizeDesign(item.design);
    if (item.imported !== undefined) {
      validateImported(item.imported);
      if (design.engine !== "mysql" || design.database !== item.imported.design.database) throw Error(tr("迁移方案与导入的原始结构不匹配"));
    }
    ids.add(item.id);
    return { ...item, design };
  });
}

function validateImported(baseline: ImportBaseline) {
  const strings = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === "string");
  if (!baseline || typeof baseline.sessionId !== "string" || baseline.design?.engine !== "mysql" ||
      !strings(baseline.reservedNames) || !strings(baseline.warnings) || !baseline.protectedTables ||
      typeof baseline.protectedTables !== "object" || Array.isArray(baseline.protectedTables) ||
      !Object.values(baseline.protectedTables).every(strings)) {
    throw Error(tr("导入的原始结构格式无效"));
  }
  normalizeDesign(baseline.design);
}

export function persistDesign(document: DesignDocument) {
  const task = queue.catch(() => {}).then(async () => {
    const current = await readDesigns();
    const saved: DesignDocument = { ...document, name: document.name.trim(), savedAt: new Date().toISOString() };
    const items = [saved, ...current.filter(item => item.id !== saved.id)];
    const raw = JSON.stringify({ version: 1, items });
    if (items.length > 100 || new TextEncoder().encode(raw).byteLength > 2 * 1024 * 1024) {
      throw Error(tr("最多保存 100 个方案，总大小不超过 2 MiB"));
    }
    await api.settingsSet(libraryKey, raw);
    return { saved, items };
  });
  queue = task;
  return task;
}

export const designApi = {
  async generate(providerId: string, engine: DesignEngine, requirement: string, current: DesignPlan | null, originTabId: string, revision = false) {
    const generated = await trackedInvoke<DesignPlan>("database_design_generate", {
      request: { providerId, engine, requirement, current, ...(revision ? { revision } : {}) }, originTabId,
    });
    return normalizeDesign(generated);
  },
  async importMysql(sessionId: string, database: string, originTabId: string) {
    const imported = await trackedInvoke<ImportBaseline>("database_design_import", { sessionId, database, originTabId });
    validateImported(imported);
    return imported;
  },
  migration: (baseline: ImportBaseline, design: DesignPlan) => invoke<MigrationPreview>("database_design_migration", { baseline, design }),
  candidateReview: (baseline: ImportBaseline, draft: DesignPlan, candidate: DesignPlan) =>
    invoke<CandidateReview>("database_design_candidate_review", { baseline, draft, candidate }),
  async adoptCandidate(baseline: ImportBaseline, draft: DesignPlan, candidate: DesignPlan, selectedIds: string[]) {
    const adopted = await invoke<DesignPlan>("database_design_candidate_adopt", { baseline, draft, candidate, selectedIds });
    return normalizeDesign(adopted);
  },
  async restoreMigration(baseline: ImportBaseline, draft: DesignPlan, change: MigrationChange) {
    const restored = await invoke<DesignPlan>("database_design_migration_restore", {
      baseline, draft, kind: change.kind, table: change.table, object: change.object,
    });
    return normalizeDesign(restored);
  },
  preview: (design: DesignPlan) => invoke<DesignPreview>("database_design_preview", { design }),
  trial: (sessionId: string, design: DesignPlan, originTabId: string) => trackedInvoke<DesignTrial>("database_design_trial", { sessionId, design, originTabId }),
};

export function toggleCandidateChange(changes: CandidateChange[], selected: ReadonlySet<string>, id: string, checked: boolean): Set<string> {
  const byId = new Map(changes.map(change => [change.id, change]));
  const next = new Set(selected);
  if (checked) {
    const pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (next.has(current)) continue;
      const change = byId.get(current);
      if (change?.status !== "ready") return new Set(selected);
      next.add(current);
      pending.push(...change.dependsOn);
    }
  } else {
    const dependents = new Map<string, string[]>();
    for (const change of changes) {
      for (const dependency of change.dependsOn) {
        const list = dependents.get(dependency) ?? [];
        list.push(change.id);
        dependents.set(dependency, list);
      }
    }
    const pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (next.delete(current)) pending.push(...(dependents.get(current) ?? []));
    }
  }
  return next;
}

export function newDesignTable(design: DesignPlan): TableDraft {
  const existing = new Set(design.tables.map(table => table.table.toLowerCase()));
  let index = design.tables.length + 1;
  while (existing.has(`table_${index}`)) index++;
  const dataType = design.engine === "sqlite" ? "INTEGER" : "BIGINT";
  return {
    table: `table_${index}`, schema: null, indexes: [], foreignKeys: [], options: {},
    columns: [{ ...newColumn(design.engine, "id"), dataType, primaryKey: true, nullable: false }],
  };
}

export function columnMeta(column: DraftColumn, index: number): ColumnMeta {
  const { name, dataType, nullable, autoIncrement, unsigned, comment, defaultMode, defaultValue } = column;
  return {
    name, ordinal: index + 1, rawType: dataType, canonical: { kind: "unknown", raw: dataType },
    nullable, autoIncrement, unsigned, comment,
    defaultValue: defaultMode === "literal" ? defaultValue : defaultMode === "null" ? "NULL" : defaultMode === "timestamp" ? "CURRENT_TIMESTAMP" : null,
  };
}

export function replaceTable(plan: DesignPlan, tableIndex: number, table: TableDraft): DesignPlan {
  const previous = plan.tables[tableIndex];
  const rename = previous.table !== table.table && plan.tables.filter(item => item.table === previous.table).length === 1;
  return {
    ...plan,
    tables: plan.tables.map((old, index) => {
      const next = index === tableIndex ? table : old;
      if (!rename) return next;
      return {
        ...next,
        foreignKeys: next.foreignKeys.map(key => key.refTable === previous.table ? { ...key, refTable: table.table } : key),
      };
    }),
  };
}

export function editColumn(plan: DesignPlan, tableIndex: number, columnIndex: number, patch: Partial<DraftColumn>): DesignPlan {
  const table = plan.tables[tableIndex];
  const old = table.columns[columnIndex];
  const next = updateColumnDraft(old, { ...patch, newName: patch.name });
  const rename = next.name !== old.name && table.columns.filter(column => column.name === old.name).length === 1;
  const columnName = (name: string) => name === old.name ? next.name : name;
  return {
    ...plan,
    tables: plan.tables.map((item, index) => {
      const own = index === tableIndex;
      if (!own && !rename) return item;
      return {
        ...item,
        columns: own ? item.columns.map((column, position) => position === columnIndex ? next : column) : item.columns,
        indexes: own && rename ? item.indexes.map(index => ({ ...index, columns: index.columns.map(column => ({ ...column, name: columnName(column.name) })) })) : item.indexes,
        foreignKeys: rename ? item.foreignKeys.map(key => ({
          ...key,
          columns: own ? key.columns.map(columnName) : key.columns,
          refColumns: key.refTable === table.table ? key.refColumns.map(columnName) : key.refColumns,
        })) : item.foreignKeys,
      };
    }),
  };
}
