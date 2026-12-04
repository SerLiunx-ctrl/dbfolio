import { makeStyles, mergeClasses, tokens } from "@fluentui/react-components";
import type { ReactNode } from "react";

const useStyles = makeStyles({
  toolbar: {
    display: "flex",
    flexWrap: "nowrap",
    alignItems: "center",
    gap: "8px",
    padding: "6px 10px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexShrink: 0,
  },
  main: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flex: "1 1 auto",
    minWidth: 0,
    overflowX: "auto",
    whiteSpace: "nowrap",
    "& > *": { flexShrink: 0 },
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flexShrink: 0,
    whiteSpace: "nowrap",
  },
});

export function TableListToolbar({ children, actions, className }: {
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const styles = useStyles();
  return (
    <div className={mergeClasses(styles.toolbar, "dw-data-toolbar", className)}>
      <div className={mergeClasses(styles.main, "dw-table-list-toolbar-main")}>{children}</div>
      <div className={mergeClasses(styles.actions, "dw-table-list-toolbar-actions")}>{actions}</div>
    </div>
  );
}
