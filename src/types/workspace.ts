export type NavPage =
  | 'chat'
  | 'desktop'
  | 'models'
  | 'tools'
  | 'docs'
  | 'settings'
  | 'vault';

export type ModelCategory =
  | 'llm'
  | 'vision'
  | 'code'
  | 'image'
  | 'stt'
  | 'tts';

export type ModelFormat = 'GGUF' | 'safetensors' | 'ONNX' | 'MLX';

export type AccentColor =
  | 'indigo'
  | 'emerald'
  | 'amber'
  | 'cyan'
  | 'rose'
  | 'slate';

export type FontFamilyOption = 'dm-sans' | 'plus-jakarta' | 'source-serif';

export type BubbleDensity = 'compact' | 'comfortable' | 'spacious';

export type BackendEngine = 'ollama' | 'llamacpp' | 'localai' | 'termux-ws';
export type OutputLengthSetting = 'short' | 'normal' | 'detailed' | 'custom';

export interface CustomToolDef {
  id: string;
  name: string;
  description: string;
  commandTemplate: string; // e.g. echo "Running {{arg}}"
  enabled: boolean;
}

export interface ToolCallRecord {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: 'running' | 'done' | 'error';
  result?: string;
  repaired?: boolean;
  startedAt: number;
  finishedAt?: number;
}

export interface ModelPermissions {
  shellExecution: boolean;
  fileReadWrite: boolean;
  packageInstall: boolean;
  devServer: boolean;
  webUpdateCheck: boolean;
}

export interface ModelConfig {
  systemInstruction: string;
  temperature: number;
  contextLength: number; // tokens, minimum rolling memory >= 20 messages enforced
  rollingMessages: number;
  topP: number;
  quantization: string;
  permissions: ModelPermissions;
}

export interface LocalModel {
  id: string;
  name: string;
  family: string;
  category: ModelCategory;
  parameters: string;
  quantization: string;
  sizeGB: number;
  contextWindow: number;
  ramRequiredGB: number;
  format: ModelFormat;
  repoId: string; // Hugging Face repo ID
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsTools: boolean;
  description: string;
  installed: boolean;
  updateAvailable?: boolean;
  speedHint: string;
  termuxFriendly: boolean;
  config: ModelConfig;
}

export interface DownloadTask {
  modelId: string;
  progress: number; // 0..100
  speedMBps: number;
  status: 'downloading' | 'verifying' | 'paused' | 'done' | 'error';
  message?: string;
}

export type GenerativeBlockType = 'actions' | 'form' | 'poll';

export interface GenerativeActionItem {
  id: string;
  label: string;
  prompt?: string;
  command?: string;
  variant?: 'primary' | 'secondary';
  openContainer?: boolean;
  openApp?: 'browser' | 'editor' | 'terminal' | 'files' | 'packages' | 'settings' | 'monitor';
  navigatePage?: NavPage;
  termuxCmd?: string;
  downloadVoiceModelId?: string;
  probeEndpoint?: boolean;
  checkConnectivity?: boolean;
  openExternalUrl?: string;
}

export interface GenerativeFormField {
  id: string;
  label: string;
  kind: 'text' | 'slider' | 'select' | 'toggle';
  defaultValue: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: string[];
}

export interface GenerativePollOption {
  id: string;
  label: string;
  detail: string;
  votes: number;
}

export interface GenerativeBlock {
  id: string;
  type: GenerativeBlockType;
  title?: string;
  description?: string;
  actions?: GenerativeActionItem[];
  fields?: GenerativeFormField[];
  submitLabel?: string;
  submittedValues?: Record<string, string | number | boolean>;
  options?: GenerativePollOption[];
  selectedOptionId?: string;
}

export interface MessageAttachment {
  id: string;
  name: string;
  kind: 'image' | 'audio' | 'file';
  sizeBytes: number;
  mimeType: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: number;
  modelId?: string;
  attachments?: MessageAttachment[];
  generativeBlocks?: GenerativeBlock[];
  toolCalls?: ToolCallRecord[];
  containerId?: string; // Renders live inline XP container desktop card inside this message
  containerOpenApp?: string;
  errorState?: {
    engine: BackendEngine;
    url: string;
    detail: string;
    guideSteps: string[];
  };
  pinned?: boolean;
  tokensEstimate?: number;
}

export interface ChatThread {
  id: string;
  title: string;
  projectId: string | null;
  modelId: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  locked?: boolean;
  pinHash?: string;
  parentThreadId?: string;
  isWelcome?: boolean;
}

export interface ProjectFile {
  id: string;
  path: string;
  language: string;
  content: string;
  updatedAt: number;
}

export interface WorkspaceProject {
  id: string;
  name: string;
  framework: 'React' | 'HTML/CSS' | 'Node' | 'Python';
  description: string;
  files: ProjectFile[];
  createdAt: number;
}

export interface TerminalEntry {
  id: string;
  type: 'input' | 'output' | 'error' | 'system';
  text: string;
  timestamp: number;
}

export interface PreviewConsoleLog {
  id: string;
  level: 'log' | 'warn' | 'error' | 'info';
  message: string;
  timestamp: number;
}

export interface GeneratedAsset {
  id: string;
  prompt: string;
  negativePrompt: string;
  modelId: string;
  width: number;
  height: number;
  steps: number;
  cfg: number;
  seed: number;
  imageUrl: string;
  createdAt: number;
}

export interface TranscriptItem {
  id: string;
  text: string;
  durationSec: number;
  modelId: string;
  createdAt: number;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export interface WorkspaceSettings {
  theme: 'dark' | 'light';
  accent: AccentColor;
  fontFamily: FontFamilyOption;
  bubbleDensity: BubbleDensity;
  animationsEnabled: boolean;
  backendEngine: BackendEngine;
  ollamaUrl: string;
  llamacppUrl: string;
  localAiUrl: string;
  termuxWsUrl: string;
  onlineUpdateCheck: boolean;
  appLockEnabled: boolean;
  appPinHash: string;
  biometricPromptEnabled: boolean;
  autoSpeakResponses: boolean;
  ttsRate: number;
  selectedVoiceURI: string;
  activeVoiceModelId: string | null;
  hideWelcomeChat: boolean;
  userName: string;
  userRole: string;
  deviceProfile: string;
  userAvatar: string;
  outputLength: OutputLengthSetting;
  customLengthNote: string;
  maxAgentSteps: number;
  customTools: CustomToolDef[];
  personaInstruction: string;
}

export interface VaultExportPayload {
  schemaVersion: number;
  exportedAt: string;
  encrypted: boolean;
  salt?: string;
  ciphertext?: string;
  data?: {
    threads: ChatThread[];
    projects: WorkspaceProject[];
    settings: Omit<WorkspaceSettings, 'appPinHash'>;
    modelConfigs: Record<string, ModelConfig>;
    installedModelIds: string[];
    downloadedVoiceModelIds?: string[];
  };
}
