import { tr } from "../../i18n";
import type { Engine } from '../../ipc/types';

export const supportsSqlImport = (engine: Engine) => engine === 'mysql' || engine === 'dameng';
export const supportsSqlTool = (engine: Engine, mode: unknown) =>
  mode === 'import' ? supportsSqlImport(engine) : mode === 'objects' && engine === 'mysql';
export const importTargetLabel = (engine: Engine | undefined) => engine === 'dameng' ? tr("模式") : tr("数据库");
