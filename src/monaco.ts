import * as monaco from "monaco-editor";
import { loader } from "@monaco-editor/react";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import { ensureSqlLanguage } from "./sqlLanguage";

type MonacoEnvironmentLike = {
  getWorker: (moduleId: string, label: string) => Worker;
};

(self as unknown as { MonacoEnvironment: MonacoEnvironmentLike }).MonacoEnvironment = {
  getWorker: (_moduleId, label) => label === "json" ? new jsonWorker() : new editorWorker(),
};

loader.config({ monaco });
ensureSqlLanguage(monaco);

export { monaco };
