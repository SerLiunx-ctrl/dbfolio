import type { ComponentPropsWithRef, CSSProperties } from "react";
import { GRID_HEADER_HEIGHT, useGridAppearance } from "../grid/gridAppearance";
import "./schema-list.css";

export function SchemaListSurface({ className, style, ...props }: ComponentPropsWithRef<"div">) {
  const { params } = useGridAppearance();
  const appearance = {
    "--dw-schema-background": params.backgroundColor,
    "--dw-schema-foreground": params.foregroundColor,
    "--dw-schema-header": params.headerBackgroundColor,
    "--dw-schema-header-ink": params.headerTextColor,
    "--dw-schema-alternate": params.oddRowBackgroundColor,
    "--dw-schema-hover": params.rowHoverColor,
    "--dw-schema-border": params.borderColor,
    "--dw-schema-radius": params.wrapperBorderRadius + "px",
    "--dw-schema-header-height": GRID_HEADER_HEIGHT + "px",
    "--dw-schema-row-height": params.rowHeight + "px",
    "--dw-schema-font-size": params.dataFontSize + "px",
    "--dw-schema-header-font-size": params.headerFontSize + "px",
    "--dw-schema-cell-padding": params.cellHorizontalPadding + "px",
  } as CSSProperties;

  return <div
    {...props}
    className={["dw-schema-scroll", "dw-data-surface", className].filter(Boolean).join(" ")}
    data-column-borders={params.columnBorder || undefined}
    style={{ ...appearance, ...style }}
  />;
}
