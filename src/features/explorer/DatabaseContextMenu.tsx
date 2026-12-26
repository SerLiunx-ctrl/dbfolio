import { tr } from "../../i18n";
import { MenuDivider, MenuItem, makeStyles, tokens } from "@fluentui/react-components";
import {
  AddRegular,
  ArrowClockwiseRegular,
  ArrowDownloadRegular,
  ArrowExportRegular,
  ArrowSwapRegular,
  BookOpenRegular,
  CodeRegular,
  DatabaseRegular,
  DeleteRegular,
  EyeOffRegular,
  EyeRegular,
  FlashRegular,
  InfoRegular,
  SettingsRegular,
  TableRegular,
} from "@fluentui/react-icons";
import { ActionContextMenu, ContextMenuSubmenu } from "../../app/ActionContextMenu";
import type { SessionRecord } from "../../ipc/types";
import { useTabStore } from "../../stores/useTabStore";
import { supportsSqlImport } from "../mysql/sqlImportCapabilities";

const useStyles = makeStyles({
  deleteItem: { color: tokens.colorPaletteRedForeground1 },
});

interface DatabaseContextMenuProps {
  x: number;
  y: number;
  session: SessionRecord;
  database: string;
  viewsHidden: boolean;
  onClose: () => void;
  onToggleViews: () => void;
  onRefresh: () => void;
  onInfo: () => void;
  onCreateDatabase: () => void;
  onDropDatabase: () => void;
}

export function DatabaseContextMenu({
  x, y, session, database, viewsHidden, onClose, onToggleViews, onRefresh, onInfo,
  onCreateDatabase, onDropDatabase,
}: DatabaseContextMenuProps) {
  const styles = useStyles();
  const { id, engine, readOnly } = session;
  const tabs = useTabStore.getState();
  const canManageDatabase = !readOnly && engine !== "sqlite";
  const isSchema = engine === "dameng";
  const importSql = (
    <MenuItem icon={<ArrowDownloadRegular />} onClick={() => tabs.openMysqlTool(id, database, "import")}>{tr("导入 SQL 文件…")}</MenuItem>
  );

  return (
    <ActionContextMenu x={x} y={y} label={tr("数据库右键菜单")} onClose={onClose}>
      <MenuItem icon={<CodeRegular />} onClick={() => tabs.openQuery(id, database)}>{tr("新建查询")}</MenuItem>
      {!readOnly && (
        <MenuItem icon={<AddRegular />} onClick={() => tabs.openCreateTable(id, database, engine)}>{tr("新建表")}</MenuItem>
      )}

      <MenuDivider />
      {engine === "mysql" ? (
        <ContextMenuSubmenu label={tr("导入与导出")} icon={<ArrowSwapRegular />}>
          {importSql}
          <MenuItem icon={<ArrowExportRegular />} onClick={() => {
            tabs.openSqlExport({ sessionId: id, database, tables: [], allTables: true });
            window.dispatchEvent(new Event("dw:show-workspace"));
          }}>{tr("导出 SQL 文件…")}</MenuItem>
        </ContextMenuSubmenu>
      ) : supportsSqlImport(engine) && importSql}
      <ContextMenuSubmenu label={tr("结构工具")} icon={<SettingsRegular />}>
        <MenuItem icon={<TableRegular />} onClick={() => tabs.openEr(id, database)}>{tr("ER 关系图")}</MenuItem>
        <MenuItem icon={<BookOpenRegular />} onClick={() => tabs.openDictionary(id, database)}>{tr("数据字典")}</MenuItem>
        {engine === "mysql" && (
          <MenuItem icon={<DatabaseRegular />} onClick={() => tabs.openMysqlTool(id, database, "objects")}>{tr("管理数据库对象…")}</MenuItem>
        )}
        {engine === "postgres" && (
          <MenuItem icon={<DatabaseRegular />} onClick={() => tabs.openPgExtensions(id, database)}>{tr("数据库扩展")}</MenuItem>
        )}
        {["mysql", "postgres", "sqlite"].includes(engine) && (
          <MenuItem icon={<FlashRegular />} onClick={() => tabs.openTriggers(id, database)}>{tr("触发器")}</MenuItem>
        )}
      </ContextMenuSubmenu>

      <MenuDivider />
      <MenuItem icon={viewsHidden ? <EyeRegular /> : <EyeOffRegular />} onClick={onToggleViews}>
        {viewsHidden ? tr("显示视图") : tr("隐藏视图")}
      </MenuItem>
      <MenuItem icon={<ArrowClockwiseRegular />} onClick={onRefresh}>{tr("刷新对象")}</MenuItem>
      <MenuItem icon={<InfoRegular />} onClick={onInfo}>{tr("数据库信息")}</MenuItem>
      {canManageDatabase && (
        <>
          <MenuDivider />
          <ContextMenuSubmenu label={isSchema ? tr("模式管理") : tr("数据库管理")} icon={<DatabaseRegular />}>
            <MenuItem icon={<AddRegular />} onClick={onCreateDatabase}>{isSchema ? tr("新建模式") : tr("新建数据库")}</MenuItem>
            <MenuDivider />
            <MenuItem className={styles.deleteItem} icon={<DeleteRegular />} onClick={onDropDatabase}>{isSchema ? tr("删除模式") : tr("删除数据库")}
            </MenuItem>
          </ContextMenuSubmenu>
        </>
      )}
    </ActionContextMenu>
  );
}
