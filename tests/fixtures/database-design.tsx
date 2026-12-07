import { FluentProvider } from '@fluentui/react-components';
import { createRoot } from 'react-dom/client';
import { AppToaster } from '../../src/app/toast';
import { DatabaseDesignWorkspace } from '../../src/features/databaseDesign/DatabaseDesignWorkspace';
import { connectionBridge } from '../../src/ipc/connectionBridge';
import type { DraftColumn, SessionRecord, TableDraft } from '../../src/ipc/types';
import { useSessionStore } from '../../src/stores/useSessionStore';
import { useSettingsStore } from '../../src/stores/useSettingsStore';
import { useAppTheme } from '../../src/theme';
import '../../src/styles.css';
import '../../src/compact.css';

const mode = new URLSearchParams(location.search).has('oled') ? 'oled' : 'light';
document.documentElement.dataset.colorMode = mode === 'oled' ? 'dark' : 'light';
document.documentElement.dataset.density = 'compact';
useSettingsStore.setState({ themeMode: mode });
connectionBridge.isOffline = () => false;

const development: SessionRecord = {
  id: 'local-mysql', name: '本地开发 MySQL', engine: 'mysql', host: '127.0.0.1', port: 3306,
  username: 'root', readOnly: false, hasPassword: true, createdAt: '', updatedAt: '',
};
const readOnly = { ...development, id: 'readonly-mysql', name: '只读 MySQL', readOnly: true };
useSessionStore.setState({
  sessions: [development, readOnly],
  statuses: {
    [development.id]: { sessionId: development.id, connected: true, serverVersion: '8.4.13' },
    [readOnly.id]: { sessionId: readOnly.id, connected: true, serverVersion: '8.4.13' },
  },
});

const column = (name: string, dataType: string, primaryKey = false): DraftColumn => ({
  id: name, name, dataType, primaryKey, nullable: false, autoIncrement: primaryKey,
  unsigned: false, defaultMode: 'none', defaultValue: '', comment: '', onUpdate: '',
});
const tables: TableDraft[] = [
  { table: 'customers', columns: [column('id', 'BIGINT', true), column('email', 'VARCHAR(180)')],
    indexes: [{ name: 'uq_customers_email', unique: true, columns: [{ name: 'email' }] }], foreignKeys: [], options: {} },
  { table: 'orders', columns: [column('id', 'BIGINT', true), column('customer_id', 'BIGINT')], indexes: [],
    foreignKeys: [{ name: 'fk_orders_customer', columns: ['customer_id'], refTable: 'customers', refColumns: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }], options: {} },
];

const calls: { command: string; args: unknown }[] = [];
let generations = 0;
const previousDatabase = 'orders_live';
const designFixture = { calls, failSave: false, destructiveRevision: false };
const noteId = 'orders.delivery_note';
const indexId = 'orders.idx_orders_delivery_note';
const deletedId = 'orders.id';
const noteChange = { kind: 'addColumn', table: 'orders', object: 'delivery_note', status: 'ready',
  description: '新增配送备注字段', before: null, after: 'delivery_note VARCHAR(120) NULL' };
const deleteChange = { kind: 'dropColumn', table: 'orders', object: 'id', status: 'manual',
  description: '移除字段需要人工处理', before: 'id BIGINT PRIMARY KEY', after: null };
const findOrders = (design: { tables: TableDraft[] }) => design.tables.find(table => table.table === 'orders')!;
Object.assign(window, {
  designFixture,
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args: Record<string, any>) => {
      calls.push({ command, args: structuredClone(args) });
      switch (command) {
        case 'settings_get':
          return sessionStorage.getItem(args.key);
        case 'settings_set':
          if (designFixture.failSave) throw new Error('模拟保存失败');
          sessionStorage.setItem(args.key, args.value);
          return;
        case 'ai_providers':
          return [{ id: 'fixture-model', name: '本地模拟服务', model: 'fixture', isDefault: true }];
        case 'database_design_import':
          return { sessionId: args.sessionId, design: { engine: 'mysql', database: args.database, tables: structuredClone(tables), assumptions: [], questions: [] },
            protectedTables: {}, reservedNames: [], warnings: [] };
        case 'database_design_generate': {
          if (args.request.revision) {
            const revision = structuredClone(args.request.current);
            const orders = findOrders(revision);
            orders.columns = orders.columns.filter(field => field.name !== 'id');
            if (!designFixture.destructiveRevision) {
              orders.columns.push({ ...column('delivery_note', 'VARCHAR(120)'), nullable: true });
              orders.indexes.push({ name: 'idx_orders_delivery_note', unique: false, columns: [{ name: 'delivery_note' }] });
            }
            return revision;
          }
          return { engine: args.request.engine, database: ++generations === 1 ? 'shop' : 'ai_revision',
            tables: structuredClone(tables), assumptions: ['客户邮箱唯一'], questions: [] };
        }
        case 'database_design_candidate_review': {
          const current = findOrders(args.draft);
          const candidate = findOrders(args.candidate);
          const changes = [];
          if (!candidate.columns.some(field => field.name === 'id')) changes.push({ ...deleteChange, id: deletedId, dependsOn: [] });
          if (!current.columns.some(field => field.name === 'delivery_note') && candidate.columns.some(field => field.name === 'delivery_note')) {
            changes.push({ ...noteChange, id: noteId, dependsOn: [] });
          }
          if (candidate.indexes.some(index => index.name === 'idx_orders_delivery_note')) {
            changes.push({ kind: 'addIndex', table: 'orders', object: 'idx_orders_delivery_note', status: 'ready',
              description: '为配送备注新增索引', before: null, after: 'INDEX idx_orders_delivery_note (delivery_note)', id: indexId, dependsOn: [noteId] });
          }
          return { changes };
        }
        case 'database_design_candidate_adopt': {
          const next = structuredClone(args.draft);
          const orders = findOrders(next);
          const candidate = findOrders(args.candidate);
          if (args.selectedIds.includes(deletedId)) throw new Error('不能采用删除字段');
          if (args.selectedIds.includes(indexId) && !args.selectedIds.includes(noteId)) throw new Error('索引需要配送备注字段');
          if (args.selectedIds.includes(noteId)) orders.columns.push(candidate.columns.find(field => field.name === 'delivery_note')!);
          if (args.selectedIds.includes(indexId)) orders.indexes.push(candidate.indexes.find(index => index.name === 'idx_orders_delivery_note')!);
          return next;
        }
        case 'database_design_migration_restore': {
          const next = structuredClone(args.draft);
          const orders = findOrders(next);
          if (args.kind !== 'dropColumn' || args.table !== 'orders' || args.object !== 'id') throw new Error('该项无法恢复');
          orders.columns.unshift(findOrders(args.baseline.design).columns[0]);
          return next;
        }
        case 'database_design_migration': {
          const orders = findOrders(args.design);
          if (!orders.columns.some(field => field.name === 'id')) return { sql: null, statements: 0, changes: [deleteChange] };
          if (orders.columns.some(field => field.name === 'delivery_note')) return { sql: 'ALTER TABLE `orders_live`.`orders` ADD COLUMN `delivery_note` VARCHAR(120) NULL;\n',
            statements: 1, changes: [noteChange] };
          return { sql: null, statements: 0, changes: [] };
        }
        case 'database_design_preview':
          return { sql: args.design.tables.map((table: TableDraft) => `CREATE TABLE ${args.design.database}.${table.table} (${table.columns.map(field => `${field.name} ${field.dataType}`).join(', ')});`).join('\n'), statements: args.design.tables.length };
        case 'database_design_trial':
          return { database: 'dbfolio_design_fixture', tables: args.design.tables.map((table: TableDraft) => table.table), foreignKeyCount: 1 };
        case 'meta_databases':
          return [{ name: previousDatabase }, { name: 'dbfolio_design_fixture' }];
        case 'meta_tables':
          return tables.map(table => ({ name: table.table, kind: 'table' }));
        case 'clipboard_write_text':
          return;
        case 'plugin:dialog|save':
          return '/tmp/orders_live-migration.sql';
        case 'sql_file_read':
          return null;
        case 'sql_file_write':
          return;
        default:
          if (command.startsWith('task_') || command.startsWith('plugin:event|')) return null;
          throw new Error(`未模拟的设计工作台命令 ${command}`);
      }
    },
    transformCallback: () => 1,
    unregisterCallback: () => {},
  },
});

function Fixture() {
  const { theme } = useAppTheme();
  return <FluentProvider theme={theme} style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
    <DatabaseDesignWorkspace tabId="design-fixture" />
    <AppToaster />
  </FluentProvider>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
