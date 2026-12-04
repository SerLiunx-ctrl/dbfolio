import { useMemo } from "react";
import { surfaceColors } from "../../appearance";
import { useSettingsStore } from "../../stores/useSettingsStore";
import { useIsDark, withAlpha } from "../../theme";

export const GRID_HEADER_HEIGHT = 38;

export function useGridAppearance() {
  const dark = useIsDark();
  const accent = useSettingsStore(s => s.resolvedAccent);
  const style = useSettingsStore(s => s.themeMode === "oled" ? "oled" : s.interfaceStyle);

  return useMemo(() => {
    const palette = surfaceColors(style, dark);
    const foreground = dark ? "#e1e7ef" : "#253449";
    return {
      dark,
      style,
      params: {
        accentColor: accent,
        backgroundColor: palette.surface,
        foregroundColor: foreground,
        headerBackgroundColor: style === "oled" ? "#000000" : style === "classic" ? (dark ? "#282d35" : "#f8f9fb") : withAlpha(accent, dark ? 0.23 : 0.12),
        headerTextColor: foreground,
        oddRowBackgroundColor: style === "oled" ? "#000000" : withAlpha(accent, style === "classic" ? 0.035 : dark ? 0.09 : 0.045),
        rowHoverColor: withAlpha(accent, 0.12),
        selectedRowBackgroundColor: withAlpha(accent, 0.19),
        borderColor: style === "oled" ? "#292929" : withAlpha(accent, dark ? 0.28 : 0.2),
        columnBorder: style === "studio",
        wrapperBorderRadius: style === "aurora" ? 10 : style === "studio" ? 2 : palette.radius,
        fontSize: 12,
        headerFontSize: 12,
        dataFontSize: 12,
        rowHeight: 28,
        cellHorizontalPadding: 8,
      },
    };
  }, [accent, dark, style]);
}
