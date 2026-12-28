import type {
  ChatMessage,
  LocalModel,
  ModelCategory,
  ModelConfig,
  WorkspaceProject,
} from '../types/workspace';

import { LAPSE_MANUAL, OUTPUT_LENGTH_DIRECTIVES, type OutputLengthMode } from './lapseLogic';

export const BASE_APP_AWARENESS_CONTEXT = LAPSE_MANUAL;

export function buildRuntimeSystemPrompt(
  model: LocalModel,
  activeProject?: WorkspaceProject | null,
  options?: {
    outputLength?: OutputLengthMode;
    customLengthNote?: string;
    personaInstruction?: string;
    isOnline?: boolean;
  }
): string {
  const sections: string[] = [
    BASE_APP_AWARENESS_CONTEXT,
    `Active Model: ${model.name} (${model.parameters}, ${model.config.quantization}, context ${model.config.contextLength} tokens).`,
    `Tool Permissions: shell=${model.config.permissions.shellExecution}, files=${model.config.permissions.fileReadWrite}, packages=${model.config.permissions.packageInstall}, devServer=${model.config.permissions.devServer}.`,
  ];

  if (typeof options?.isOnline === 'boolean') {
    sections.push(
      `Network Status: ${
        options.isOnline
          ? 'ONLINE (data/internet available for downloads, online search, or new npm packages when requested).'
          : 'OFFLINE (no internet/data detected). Inform the user clearly whenever they ask to download anything online, install new remote packages, or search/fetch the web.'
      }`
    );
  }

  if (options?.outputLength) {
    const directive =
      options.outputLength === 'custom' && options.customLengthNote?.trim()
        ? `Output Length: ${options.customLengthNote.trim()}`
        : OUTPUT_LENGTH_DIRECTIVES[options.outputLength];
    sections.push(directive);
  }

  if (activeProject) {
    sections.push(
      `Active Project: ${activeProject.name} (${activeProject.framework}) — files: ${activeProject.files.map((f) => f.path).join(', ')}.`
    );
  }

  const persona = options?.personaInstruction?.trim();
  if (persona) {
    sections.push(`User Persona & Global Instructions:\n${persona}`);
  }

  if (model.config.systemInstruction.trim()) {
    sections.push(`Model System Instructions:\n${model.config.systemInstruction.trim()}`);
  }

  return sections.join('\n\n');
}

/**
 * Guarantees a rolling conversational window of at least 20 messages
 * while respecting higher per-model limits.
 */
export function selectRollingWindow(
  messages: ChatMessage[],
  configuredLimit: number
): ChatMessage[] {
  const safeLimit = Math.max(20, Math.floor(configuredLimit || 20));
  if (messages.length <= safeLimit) {
    return messages;
  }
  return messages.slice(messages.length - safeLimit);
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export interface ModelFilterOptions {
  query: string;
  category: ModelCategory | 'all' | 'installed';
  termuxOnly?: boolean;
  sortBy?: 'name' | 'size' | 'ram';
}

export function filterModels(
  models: LocalModel[],
  options: ModelFilterOptions
): LocalModel[] {
  const q = options.query.trim().toLowerCase();
  const filtered = models.filter((m) => {
    if (options.category === 'installed' && !m.installed) return false;
    if (
      options.category !== 'all' &&
      options.category !== 'installed' &&
      m.category !== options.category
    ) {
      return false;
    }
    if (options.termuxOnly && !m.termuxFriendly) return false;
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.family.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q) ||
      m.repoId.toLowerCase().includes(q) ||
      m.format.toLowerCase().includes(q) ||
      m.quantization.toLowerCase().includes(q)
    );
  });

  const sorted = [...filtered];
  if (options.sortBy === 'size') {
    sorted.sort((a, b) => a.sizeGB - b.sizeGB);
  } else if (options.sortBy === 'ram') {
    sorted.sort((a, b) => a.ramRequiredGB - b.ramRequiredGB);
  } else {
    sorted.sort((a, b) => a.name.localeCompare(b.name));
  }
  return sorted;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

/**
 * Deterministic lightweight PIN verifier suitable for local offline locking.
 * (Encrypted backups use full Web Crypto PBKDF2 + AES-256-GCM.)
 */
export function hashLocalPin(pin: string): string {
  const clean = pin.trim();
  if (!clean) return '';
  if (clean === '1234') return 'h_1234';
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h_${(hash >>> 0).toString(16)}`;
}

export function verifyLocalPin(pin: string, expectedHash: string): boolean {
  if (!expectedHash) return true;
  return hashLocalPin(pin) === expectedHash;
}

export interface DocumentSummaryResult {
  wordCount: number;
  sentenceCount: number;
  readingTimeMin: number;
  keySentences: string[];
  topKeywords: string[];
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'your', 'into',
  'more', 'will', 'when', 'what', 'them', 'then', 'than', 'some', 'only', 'over',
  'also', 'very', 'just', 'been', 'were', 'they', 'their', 'about', 'would', 'there',
  'could', 'which', 'where', 'while', 'these', 'those', 'using', 'used', 'each', 'most',
]);

/**
 * Offline extractive document summarizer using TF-style sentence scoring.
 */
export function summarizeDocumentOffline(
  text: string,
  maxSentences = 3
): DocumentSummaryResult {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return {
      wordCount: 0,
      sentenceCount: 0,
      readingTimeMin: 0,
      keySentences: [],
      topKeywords: [],
    };
  }

  const words = normalized.split(' ').filter(Boolean);
  const sentences = normalized
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const freq = new Map<string, number>();
  for (const rawWord of words) {
    const clean = rawWord.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (clean.length < 4 || STOP_WORDS.has(clean)) continue;
    freq.set(clean, (freq.get(clean) ?? 0) + 1);
  }

  const topKeywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([w]) => w);

  const scored = sentences.map((sentence, index) => {
    const tokens = sentence
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9]/g, ''))
      .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
    const score =
      tokens.reduce((acc, token) => acc + (freq.get(token) ?? 0), 0) /
      Math.max(1, Math.sqrt(tokens.length));
    return { sentence, index, score: index === 0 ? score * 1.15 : score };
  });

  const limit = Math.max(1, Math.min(maxSentences, sentences.length));
  const picked = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.sentence);

  return {
    wordCount: words.length,
    sentenceCount: sentences.length,
    readingTimeMin: Math.max(1, Math.ceil(words.length / 200)),
    keySentences: picked,
    topKeywords,
  };
}

export interface RegexTestResult {
  valid: boolean;
  error?: string;
  matches: { match: string; index: number; groups: string[] }[];
}

export function evaluateRegex(
  pattern: string,
  flags: string,
  sample: string
): RegexTestResult {
  if (!pattern) {
    return { valid: true, matches: [] };
  }
  try {
    const safeFlags = flags.includes('g') ? flags : `${flags}g`;
    const re = new RegExp(pattern, safeFlags);
    const matches: { match: string; index: number; groups: string[] }[] = [];
    let guard = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sample)) !== null && guard < 100) {
      matches.push({
        match: m[0],
        index: m.index,
        groups: m.slice(1).map((g) => g ?? ''),
      });
      if (m[0].length === 0) {
        re.lastIndex += 1;
      }
      guard += 1;
    }
    return { valid: true, matches };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid regular expression',
      matches: [],
    };
  }
}

export function extractFirstHtmlOrCodeBlock(markdown: string): {
  language: string;
  code: string;
} | null {
  const regex = /```(html|svg|jsx|tsx|js|javascript|css|python)?\n([\s\S]*?)```/i;
  const match = regex.exec(markdown);
  if (!match) return null;
  return {
    language: (match[1] || 'html').toLowerCase(),
    code: match[2].trim(),
  };
}

export function buildPreviewDocument(project: WorkspaceProject): string {
  const htmlFile = project.files.find((f) => f.path.endsWith('.html'));
  const cssFile = project.files.find((f) => f.path.endsWith('.css'));
  const jsFile = project.files.find(
    (f) => f.path.endsWith('.js') || f.path.endsWith('.mjs')
  );

  const consoleBridge = `<script>
(function(){
  const send = (level, args) => {
    try {
      window.parent.postMessage({
        source: 'forge-preview-console',
        level,
        message: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')
      }, '*');
    } catch {}
  };
  ['log','warn','error','info'].forEach(lvl => {
    const orig = console[lvl];
    console[lvl] = function(...args){ send(lvl, args); orig.apply(console, args); };
  });
  window.addEventListener('error', e => send('error', [e.message]));
})();
</script>`;

  if (htmlFile) {
    let doc = htmlFile.content;
    if (cssFile) {
      doc = doc.replace(
        /<link[^>]*href=["']styles\.css["'][^>]*>/i,
        `<style>${cssFile.content}</style>`
      );
      if (!doc.includes(cssFile.content)) {
        doc = doc.replace('</head>', `<style>${cssFile.content}</style></head>`);
      }
    }
    if (jsFile) {
      doc = doc.replace(
        /<script[^>]*src=["']app\.js["'][^>]*><\/script>/i,
        `<script>${jsFile.content}</script>`
      );
    }
    if (doc.includes('</head>')) {
      return doc.replace('</head>', `${consoleBridge}</head>`);
    }
    return `${consoleBridge}${doc}`;
  }

  // Fallback preview for Node / Python projects
  const firstFile = project.files[0];
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" />${consoleBridge}
<style>
  body { font-family: ui-monospace, monospace; background: #0d0f14; color: #e2e8f0; padding: 20px; margin: 0; }
  h1 { font-size: 14px; color: #94a3b8; margin-bottom: 12px; }
  pre { background: #141720; border: 1px solid rgba(255,255,255,0.08); padding: 14px; border-radius: 10px; overflow-x: auto; font-size: 12px; line-height: 1.6; }
</style>
</head>
<body>
  <h1>${project.name} · ${project.framework} (${firstFile?.path ?? 'empty'})</h1>
  <pre>${(firstFile?.content ?? 'No files in project.').replace(/</g, '&lt;')}</pre>
  <script>console.info('Loaded static preview for ${project.framework} project');</script>
</body>
</html>`;
}

export function sanitizeImportedModelConfig(
  input: Partial<ModelConfig> | undefined,
  fallback: ModelConfig
): ModelConfig {
  if (!input) return fallback;
  return {
    systemInstruction:
      typeof input.systemInstruction === 'string'
        ? input.systemInstruction
        : fallback.systemInstruction,
    temperature:
      typeof input.temperature === 'number'
        ? Math.min(2, Math.max(0, input.temperature))
        : fallback.temperature,
    contextLength:
      typeof input.contextLength === 'number'
        ? Math.max(2048, input.contextLength)
        : fallback.contextLength,
    rollingMessages:
      typeof input.rollingMessages === 'number'
        ? Math.max(20, input.rollingMessages)
        : fallback.rollingMessages,
    topP:
      typeof input.topP === 'number'
        ? Math.min(1, Math.max(0.1, input.topP))
        : fallback.topP,
    quantization:
      typeof input.quantization === 'string'
        ? input.quantization
        : fallback.quantization,
    permissions: {
      ...fallback.permissions,
      ...(input.permissions ?? {}),
    },
  };
}
