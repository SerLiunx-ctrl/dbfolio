import { getDesktopPlatform } from "./platform";

export function credentialStoreName(): string {
  const platform = getDesktopPlatform();
  if (platform === "macos") return "macOS 钥匙串";
  if (platform === "windows") return "Windows 凭据管理器";
  return "系统凭据存储";
}
