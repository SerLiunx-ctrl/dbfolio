import { invoke } from "@tauri-apps/api/core";
import { configureLanguage, LANGUAGE_KEY, resolveLanguage, type LanguageSetting } from "./i18n";

async function start() {
  const saved = await invoke<string | null>("settings_get", { key: LANGUAGE_KEY }).catch(() => null);
  const setting: LanguageSetting = saved === "zh-CN" || saved === "en" ? saved : "system";
  const language = resolveLanguage(setting, navigator.language);
  document.documentElement.lang = language;
  // Monaco 在模块求值时读取语言资源。英文使用内置资源，中文必须先加载对应版本的语言包。
  if (language === "zh-CN") await import("monaco-editor/nls/lang/zh-cn");
  const catalog = language === "en" ? (await import("./i18n/en")).default : {};
  configureLanguage(setting, language, catalog);
  await invoke("set_app_language", { language }).catch(error => console.warn("Native locale", error));
  await import("./render");
}

void start().catch(error => {
  console.error(error);
  const root = document.getElementById("root");
  if (root) root.textContent = document.documentElement.lang === "en"
    ? "DBFolio could not start. Check the installation files and try again."
    : "DBFolio 启动失败，请检查安装文件后重试。";
});
