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
// 当前界面统一使用中文；表数据与查询结果共用默认提示。
provideGlobalGridOptions({
  localeText: {
    noRowsToShow: "暂无数据",
    loadingOoo: "正在加载…",
    ariaHeaderSelection: "选择全部行",
    ariaChecked: "已选中",
    ariaUnchecked: "未选中",
    ariaIndeterminate: "部分选中",
    ariaToggleCellValue: "按空格键切换单元格值",
    ariaRowSelect: "按空格键选中行",
    ariaRowDeselect: "按空格键取消选中行",
    ariaRowSelectAll: "按空格键切换全选",
    ariaRowToggleSelection: "按空格键切换行选中状态",
    ariaRowSelectionDisabled: "此行无法选中",
    ariaSortableColumn: "按回车键排序",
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
