import { tr } from "../../i18n";
// Top-level names from older versions remain verbatim, including literal slashes.
const FOLDER_PATH_PREFIX = "\u001fdbfolio-folder:";

export function folderKey(path: readonly string[]): string {
  const root = path[0];
  if (!root) throw Error(tr("请输入文件夹名称"));
  if (path.length === 1 && !root.startsWith(FOLDER_PATH_PREFIX)) return root;
  return FOLDER_PATH_PREFIX + JSON.stringify(path);
}

function folderPath(key: string): string[] {
  if (key.startsWith(FOLDER_PATH_PREFIX)) {
    try {
      const parts: unknown = JSON.parse(key.slice(FOLDER_PATH_PREFIX.length));
      if (Array.isArray(parts) && parts.length && parts.every(part => typeof part === "string" && part.trim())
        && folderKey(parts) === key) {
        return parts;
      }
    } catch {
      // Old names and malformed imports still display as literal top-level names.
    }
  }
  return [key];
}

export function folderName(key: string): string {
  const path = folderPath(key);
  return path[path.length - 1];
}

export function folderLabel(key: string): string {
  return folderPath(key).join(" / ");
}

export function folderParent(key: string): string | null {
  const path = folderPath(key);
  return path.length > 1 ? folderKey(path.slice(0, -1)) : null;
}

export function childFolderKey(parent: string | null, name: string): string {
  return folderKey(parent === null ? [name] : [...folderPath(parent), name]);
}

export function folderIncludes(ancestor: string, key: string): boolean {
  const root = folderPath(ancestor);
  const path = folderPath(key);
  return root.length <= path.length && root.every((part, index) => path[index] === part);
}

export function renamedFolderKey(key: string, from: string, to: string): string {
  return folderKey([...folderPath(to), ...folderPath(key).slice(folderPath(from).length)]);
}

export function expandFolderKeys(keys: readonly string[]): string[] {
  const ordered = new Set<string>();
  for (const key of keys) {
    if (!key.trim()) continue;
    const path = folderPath(key);
    for (let length = 1; length < path.length; length++) {
      ordered.add(folderKey(path.slice(0, length)));
    }
    ordered.add(key);
  }
  return Array.from(ordered);
}
