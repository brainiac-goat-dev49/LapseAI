// Loads core editor UI contributions (find, folding, suggest, hover, codicons)
// without importing monaco-editor's barrel language registry, which uses dynamic
// import() chunks that can fail with stale Vite dep hashes in dev mode.
import 'monaco-editor/internal/common/workers.js';
import * as monaco from 'monaco-editor/editor/editor.api.js';

import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';

import * as htmlLang from 'monaco-editor/languages/definitions/html/html.js';
import * as cssLang from 'monaco-editor/languages/definitions/css/css.js';
import * as scssLang from 'monaco-editor/languages/definitions/scss/scss.js';
import * as lessLang from 'monaco-editor/languages/definitions/less/less.js';
import * as jsLang from 'monaco-editor/languages/definitions/javascript/javascript.js';
import * as tsLang from 'monaco-editor/languages/definitions/typescript/typescript.js';
import * as markdownLang from 'monaco-editor/languages/definitions/markdown/markdown.js';
import * as pythonLang from 'monaco-editor/languages/definitions/python/python.js';
import * as shellLang from 'monaco-editor/languages/definitions/shell/shell.js';
import * as yamlLang from 'monaco-editor/languages/definitions/yaml/yaml.js';
import * as xmlLang from 'monaco-editor/languages/definitions/xml/xml.js';
import * as sqlLang from 'monaco-editor/languages/definitions/sql/sql.js';

import {
  setupMode as setupHtmlMode,
  type HtmlModeDefaults,
} from 'monaco-editor/languages/features/html/htmlMode.js';
import {
  setupMode as setupCssMode,
  type CssModeDefaults,
} from 'monaco-editor/languages/features/css/cssMode.js';
import {
  setupMode as setupJsonMode,
  type JsonModeDefaults,
} from 'monaco-editor/languages/features/json/jsonMode.js';
import {
  setupJavaScript,
  setupTypeScript,
  type TsModeDefaults,
} from 'monaco-editor/languages/features/typescript/tsMode.js';

interface MonarchDef {
  readonly conf: monaco.languages.LanguageConfiguration;
  readonly language: monaco.languages.IMonarchLanguage;
}

interface StaticLanguageEntry {
  readonly id: string;
  readonly extensions: string[];
  readonly aliases?: string[];
  readonly mimetypes?: string[];
  readonly def?: MonarchDef;
}

const STATIC_LANGUAGES: readonly StaticLanguageEntry[] = [
  {
    id: 'html',
    extensions: ['.html', '.htm', '.shtml', '.xhtml'],
    aliases: ['HTML', 'htm', 'html'],
    mimetypes: ['text/html'],
    def: htmlLang,
  },
  {
    id: 'css',
    extensions: ['.css'],
    aliases: ['CSS', 'css'],
    mimetypes: ['text/css'],
    def: cssLang,
  },
  {
    id: 'scss',
    extensions: ['.scss'],
    aliases: ['SCSS', 'scss'],
    mimetypes: ['text/x-scss'],
    def: scssLang,
  },
  {
    id: 'less',
    extensions: ['.less'],
    aliases: ['Less', 'less'],
    mimetypes: ['text/x-less'],
    def: lessLang,
  },
  {
    id: 'javascript',
    extensions: ['.js', '.mjs', '.cjs', '.jsx'],
    aliases: ['JavaScript', 'javascript', 'js'],
    mimetypes: ['text/javascript'],
    def: jsLang,
  },
  {
    id: 'typescript',
    extensions: ['.ts', '.tsx', '.mts', '.cts'],
    aliases: ['TypeScript', 'typescript', 'ts'],
    def: tsLang,
  },
  {
    id: 'json',
    extensions: ['.json', '.babelrc', '.eslintrc'],
    aliases: ['JSON', 'json'],
    mimetypes: ['application/json'],
  },
  {
    id: 'markdown',
    extensions: ['.md', '.markdown'],
    aliases: ['Markdown', 'markdown'],
    def: markdownLang,
  },
  {
    id: 'python',
    extensions: ['.py'],
    aliases: ['Python', 'py'],
    def: pythonLang,
  },
  {
    id: 'shell',
    extensions: ['.sh', '.bash', '.zsh'],
    aliases: ['Shell', 'sh'],
    def: shellLang,
  },
  {
    id: 'yaml',
    extensions: ['.yaml', '.yml'],
    aliases: ['YAML', 'yaml', 'yml'],
    def: yamlLang,
  },
  {
    id: 'xml',
    extensions: ['.xml', '.svg'],
    aliases: ['XML', 'xml'],
    def: xmlLang,
  },
  {
    id: 'sql',
    extensions: ['.sql'],
    aliases: ['SQL', 'sql'],
    def: sqlLang,
  },
];

function createHtmlDefaults(languageId: string): HtmlModeDefaults {
  const onDidChangeEmitter = new monaco.Emitter<HtmlModeDefaults>();
  return {
    languageId,
    onDidChange: onDidChangeEmitter.event,
    options: {
      format: {
        tabSize: 2,
        insertSpaces: true,
        wrapLineLength: 120,
        indentInnerHtml: false,
        preserveNewLines: true,
        endWithNewline: false,
        extraLiners: 'head, body, /html',
        wrapAttributes: 'auto',
      },
      suggest: {},
      data: { useDefaultDataProvider: true },
    },
    modeConfiguration: {
      completionItems: true,
      hovers: true,
      documentSymbols: true,
      links: true,
      documentHighlights: true,
      rename: true,
      colors: true,
      foldingRanges: true,
      selectionRanges: true,
      diagnostics: true,
      documentFormattingEdits: true,
      documentRangeFormattingEdits: true,
    },
  };
}

function createCssDefaults(languageId: string): CssModeDefaults {
  const onDidChangeEmitter = new monaco.Emitter<CssModeDefaults>();
  const options: Record<string, unknown> = {
    validate: true,
    data: { useDefaultDataProvider: true },
    format: {
      newlineBetweenSelectors: true,
      newlineBetweenRules: true,
      spaceAroundSelectorSeparator: false,
      braceStyle: 'collapse',
    },
  };
  return {
    languageId,
    onDidChange: onDidChangeEmitter.event,
    options,
    diagnosticsOptions: options,
    modeConfiguration: {
      completionItems: true,
      hovers: true,
      documentSymbols: true,
      definitions: true,
      references: true,
      documentHighlights: true,
      rename: true,
      colors: true,
      foldingRanges: true,
      diagnostics: true,
      selectionRanges: true,
      documentFormattingEdits: true,
      documentRangeFormattingEdits: true,
    },
  };
}

function createJsonDefaults(): JsonModeDefaults {
  const onDidChangeEmitter = new monaco.Emitter<JsonModeDefaults>();
  return {
    languageId: 'json',
    onDidChange: onDidChangeEmitter.event,
    diagnosticsOptions: {
      validate: true,
      allowComments: true,
      schemas: [],
      enableSchemaRequest: false,
      schemaRequest: 'warning',
      schemaValidation: 'warning',
      comments: 'error',
      trailingCommas: 'error',
    },
    modeConfiguration: {
      documentFormattingEdits: true,
      documentRangeFormattingEdits: true,
      completionItems: true,
      hovers: true,
      documentSymbols: true,
      tokens: true,
      colors: true,
      foldingRanges: true,
      diagnostics: true,
      selectionRanges: true,
    },
  };
}

function createTsDefaults(compilerOptions: Record<string, unknown>, noSemanticValidation: boolean): TsModeDefaults {
  const onDidChangeEmitter = new monaco.Emitter<TsModeDefaults>();
  const onDidExtraLibsChangeEmitter = new monaco.Emitter<void>();
  const diagnosticsOptions: Record<string, unknown> = {
    noSemanticValidation,
    noSyntaxValidation: false,
    onlyVisible: false,
  };
  return {
    onDidChange: onDidChangeEmitter.event,
    onDidExtraLibsChange: onDidExtraLibsChangeEmitter.event,
    workerOptions: {},
    inlayHintsOptions: {},
    modeConfiguration: {
      completionItems: true,
      hovers: true,
      documentSymbols: true,
      definitions: true,
      references: true,
      documentHighlights: true,
      rename: true,
      diagnostics: true,
      documentRangeFormattingEdits: true,
      signatureHelp: true,
      onTypeFormattingEdits: true,
      codeActions: true,
      inlayHints: true,
    },
    getCompilerOptions: () => compilerOptions,
    getDiagnosticsOptions: () => diagnosticsOptions,
    getExtraLibs: () => ({}),
    getEagerModelSync: () => false,
  };
}

let initialized = false;

export function ensureMonacoReady(): void {
  if (initialized) return;
  initialized = true;

  (self as unknown as { MonacoEnvironment?: { getWorker: (_id: string, label: string) => Worker } }).MonacoEnvironment = {
    getWorker(_workerId: string, label: string) {
      if (label === 'json') return new jsonWorker();
      if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
      if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
      if (label === 'typescript' || label === 'javascript') return new tsWorker();
      return new editorWorker();
    },
  };

  for (const entry of STATIC_LANGUAGES) {
    monaco.languages.register({
      id: entry.id,
      extensions: entry.extensions,
      aliases: entry.aliases,
      mimetypes: entry.mimetypes,
    });
    if (entry.def) {
      monaco.languages.setLanguageConfiguration(entry.id, entry.def.conf);
      monaco.languages.setMonarchTokensProvider(entry.id, entry.def.language);
    }
  }

  monaco.languages.onLanguage('html', () => {
    setupHtmlMode(createHtmlDefaults('html'));
  });

  for (const id of ['css', 'scss', 'less'] as const) {
    monaco.languages.onLanguage(id, () => {
      setupCssMode(createCssDefaults(id));
    });
  }

  monaco.languages.onLanguage('json', () => {
    setupJsonMode(createJsonDefaults());
  });

  monaco.languages.onLanguage('typescript', () => {
    setupTypeScript(createTsDefaults({ allowNonTsExtensions: true, target: 99 }, false));
  });

  monaco.languages.onLanguage('javascript', () => {
    setupJavaScript(createTsDefaults({ allowNonTsExtensions: true, allowJs: true, target: 99 }, true));
  });

  monaco.editor.defineTheme('lapse', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6a7b92', fontStyle: 'italic' },
      { token: 'keyword', foreground: '7aa2f7' },
      { token: 'string', foreground: '9ece6a' },
      { token: 'number', foreground: 'ff9e64' },
      { token: 'type', foreground: '2ac3de' },
    ],
    colors: {
      'editor.background': '#0f1219',
      'editor.foreground': '#dce4f0',
      'editorLineNumber.foreground': '#4f5d75',
      'editor.lineHighlightBackground': '#171c27',
      'editorCursor.foreground': '#60a5fa',
      'editor.selectionBackground': '#25395d',
    },
  });

  monaco.editor.defineTheme('lapse-xp', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '008000', fontStyle: 'italic' },
      { token: 'keyword', foreground: '0000ff' },
      { token: 'string', foreground: 'a31515' },
      { token: 'number', foreground: '098658' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#111111',
      'editorLineNumber.foreground': '#6e6e6e',
      'editor.lineHighlightBackground': '#f0f6ff',
      'editorCursor.foreground': '#0054e3',
      'editor.selectionBackground': '#b6d4fe',
    },
  });
}

export { monaco };
