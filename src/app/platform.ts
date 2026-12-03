import { isTauri } from "@tauri-apps/api/core";

export function getDesktopPlatform(): "macos" | "windows" | "other" {
  const platform = globalThis.navigator?.platform ?? "";
  if (platform.startsWith("Mac")) return "macos";
  if (platform.startsWith("Win")) return "windows";
  return "other";
}

export function isMacDesktopApp(): boolean {
  return isTauri() && getDesktopPlatform() === "macos";
}
