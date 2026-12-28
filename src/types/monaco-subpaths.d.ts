declare module 'monaco-editor/editor/editor.api.js' {
  export * from 'monaco-editor';
}

declare module 'monaco-editor/internal/common/workers.js' {}

declare module 'monaco-editor/languages/definitions/html/html.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/css/css.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/scss/scss.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/less/less.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/javascript/javascript.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/typescript/typescript.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/markdown/markdown.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/python/python.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/shell/shell.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/yaml/yaml.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/xml/xml.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}
declare module 'monaco-editor/languages/definitions/sql/sql.js' {
  import type * as monaco from 'monaco-editor';
  export const conf: monaco.languages.LanguageConfiguration;
  export const language: monaco.languages.IMonarchLanguage;
}

declare module 'monaco-editor/languages/features/html/htmlMode.js' {
  import type * as monaco from 'monaco-editor';
  export interface HtmlModeDefaults {
    readonly languageId: string;
    readonly onDidChange: monaco.IEvent<HtmlModeDefaults>;
    readonly options: Record<string, unknown>;
    readonly modeConfiguration: Record<string, boolean>;
  }
  export function setupMode(defaults: HtmlModeDefaults): monaco.IDisposable;
}

declare module 'monaco-editor/languages/features/css/cssMode.js' {
  import type * as monaco from 'monaco-editor';
  export interface CssModeDefaults {
    readonly languageId: string;
    readonly onDidChange: monaco.IEvent<CssModeDefaults>;
    readonly options: Record<string, unknown>;
    readonly diagnosticsOptions: Record<string, unknown>;
    readonly modeConfiguration: Record<string, boolean>;
  }
  export function setupMode(defaults: CssModeDefaults): monaco.IDisposable;
}

declare module 'monaco-editor/languages/features/json/jsonMode.js' {
  import type * as monaco from 'monaco-editor';
  export interface JsonModeDefaults {
    readonly languageId: string;
    readonly onDidChange: monaco.IEvent<JsonModeDefaults>;
    readonly diagnosticsOptions: Record<string, unknown>;
    readonly modeConfiguration: Record<string, boolean>;
  }
  export function setupMode(defaults: JsonModeDefaults): monaco.IDisposable;
}

declare module 'monaco-editor/languages/features/typescript/tsMode.js' {
  import type * as monaco from 'monaco-editor';
  export interface TsModeDefaults {
    readonly onDidChange: monaco.IEvent<TsModeDefaults>;
    readonly onDidExtraLibsChange: monaco.IEvent<void>;
    readonly workerOptions: Record<string, unknown>;
    readonly inlayHintsOptions: Record<string, unknown>;
    readonly modeConfiguration: Record<string, boolean>;
    getCompilerOptions(): Record<string, unknown>;
    getDiagnosticsOptions(): Record<string, unknown>;
    getExtraLibs(): Record<string, { content: string; version: number }>;
    getEagerModelSync(): boolean;
  }
  export function setupTypeScript(defaults: TsModeDefaults): void;
  export function setupJavaScript(defaults: TsModeDefaults): void;
}
