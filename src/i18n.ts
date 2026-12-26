/** 中文源文案同时作为稳定的查找键。仅用于应用自身的文案，绝不解析用户数据或 SQL。 */
export type AppLanguage = "zh-CN" | "en";
export type LanguageSetting = AppLanguage | "system";
export const LANGUAGE_KEY = "ui_language";
export let appLanguage: AppLanguage = "zh-CN";
export let languageSetting: LanguageSetting = "system";
// 英文词条按第一个参数的数量区分单复数，源语言和固定文案无需额外分支。
type Catalog = Readonly<Record<string, string | { one: string; other: string }>>;
let messages: Catalog = {};

export function resolveLanguage(setting: LanguageSetting, system: string): AppLanguage {
  if (setting !== "system") return setting;
  return /^zh(?:-|$)/i.test(system) ? "zh-CN" : "en";
}

export function setLanguagePreference(setting: LanguageSetting) {
  languageSetting = setting;
}

// 在导入工作台和编辑器前初始化，保证静态菜单、键盘命令和组件使用同一语言。
export function configureLanguage(setting: LanguageSetting, language: AppLanguage, catalog: Catalog) {
  languageSetting = setting;
  appLanguage = language;
  messages = catalog;
}

export function tr(source: string, ...values: unknown[]): string {
  const message = Object.prototype.hasOwnProperty.call(messages, source) ? messages[source] : source;
  const text = typeof message === "string" ? message
    : values[0] === 1 || values[0] === "1" ? message.one : message.other;
  if (!values.length) return text;
  // 仅替换模板自身的占位符，参数中的花括号、美元符号等保持原样。
  return text.replace(/\{(\d+)\}/g, (match, index) => index < values.length ? String(values[index]) : match);
}
