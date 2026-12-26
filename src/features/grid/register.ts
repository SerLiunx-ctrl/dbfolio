import { tr } from "../../i18n";
import { useMemo } from "react";
import {
  AllCommunityModule,
  ModuleRegistry,
  colorSchemeDark,
  provideGlobalGridOptions,
  themeQuartz,
} from "ag-grid-community";
import { GRID_HEADER_HEIGHT, useGridAppearance } from "./gridAppearance";

ModuleRegistry.registerModules([AllCommunityModule]);
// 表数据与查询结果共用默认提示。
provideGlobalGridOptions({
  localeText: {
    noRowsToShow: tr("暂无数据"),
    loadingOoo: tr("正在加载…"),
    ariaHeaderSelection: tr("选择全部行"),
    ariaChecked: tr("已选中"),
    ariaUnchecked: tr("未选中"),
    ariaIndeterminate: tr("部分选中"),
    ariaToggleCellValue: tr("按空格键切换单元格值"),
    ariaRowSelect: tr("按空格键选中行"),
    ariaRowDeselect: tr("按空格键取消选中行"),
    ariaRowSelectAll: tr("按空格键切换全选"),
    ariaRowToggleSelection: tr("按空格键切换行选中状态"),
    ariaRowSelectionDisabled: tr("此行无法选中"),
    ariaSortableColumn: tr("按回车键排序"),
  },
});

export function useGridTheme() {
  const { dark, style, params } = useGridAppearance();
  return useMemo(() => (dark ? themeQuartz.withPart(colorSchemeDark) : themeQuartz).withParams({
    ...params,
    headerHeight: style === "classic" ? GRID_HEADER_HEIGHT : 46,
    ...(style === "oled" ? { checkboxUncheckedBorderColor: "#858585", checkboxUncheckedBackgroundColor: "#000000" } : {}),
  }), [dark, style, params]);
}
