import { tr } from "../i18n";
import { getDesktopPlatform } from "./platform";

export function credentialStoreName(): string {
  const platform = getDesktopPlatform();
  if (platform === "macos") return tr("macOS 钥匙串");
  if (platform === "windows") return tr("Windows 凭据管理器");
  return tr("系统凭据存储");
}
