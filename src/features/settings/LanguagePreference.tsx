import { useState } from "react";
import { Field, Select } from "@fluentui/react-components";
import { api } from "../../ipc";
import { useNotify } from "../../app/toast";
import { appLanguage, LANGUAGE_KEY, languageSetting, setLanguagePreference, resolveLanguage, tr, type LanguageSetting } from "../../i18n";

// 切换时不刷新 WebView。关闭应用时仍由正常的事务和未保存修改检查负责。
export function LanguagePreference() {
  const [choice, setChoice] = useState(languageSetting);
  const [saving, setSaving] = useState(false);
  const notify = useNotify();
  const change = async (value: LanguageSetting) => {
    setSaving(true);
    try {
      await api.settingsSet(LANGUAGE_KEY, value);
      setLanguagePreference(value);
      setChoice(value);
    } catch (error) {
      notify.error(error, tr("保存语言设置失败"));
    } finally {
      setSaving(false);
    }
  };
  const pending = resolveLanguage(choice, navigator.language) !== appLanguage;
  return <Field label={tr("界面语言 / Language")} hint={pending ? <span role="status" className="dw-language-notice">{tr("已保存。请退出并重新打开 DBFolio 以切换语言。")}</span> : undefined}>
    <Select size="small" disabled={saving} value={choice}
      onChange={(_, data) => void change(data.value as LanguageSetting)}>
      <option value="system">{tr("跟随系统")}</option>
      <option value="zh-CN" lang="zh-CN">简体中文</option>
      <option value="en" lang="en">English</option>
    </Select>
  </Field>;
}
