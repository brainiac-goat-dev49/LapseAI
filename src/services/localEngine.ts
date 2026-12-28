import type {
  BackendEngine,
  ChatMessage,
  LocalModel,
  MessageAttachment,
  WorkspaceProject,
  WorkspaceSettings,
} from '../types/workspace';
import { getModelSetupGuide } from '../utils/lapseLogic';
import {
  buildRuntimeSystemPrompt,
  selectRollingWindow,
} from '../utils/workspaceLogic';

export interface EndpointProbeResult {
  reachable: boolean;
  engine: BackendEngine;
  url: string;
  message: string;
  latencyMs: number;
}

export function getEngineBaseUrl(settings: WorkspaceSettings): string {
  switch (settings.backendEngine) {
    case 'ollama':
      return settings.ollamaUrl.replace(/\/$/, '');
    case 'llamacpp':
      return settings.llamacppUrl.replace(/\/$/, '');
    case 'localai':
      return settings.localAiUrl.replace(/\/$/, '');
    case 'termux-ws':
      return settings.termuxWsUrl.replace(/\/$/, '');
  }
}

export async function probeLocalEndpoint(
  settings: WorkspaceSettings
): Promise<EndpointProbeResult> {
  const engine = settings.backendEngine;
  const base = getEngineBaseUrl(settings);

  if (engine === 'termux-ws') {
    return await new Promise<EndpointProbeResult>((resolve) => {
      const start = performance.now();
      let settled = false;
      try {
        const ws = new WebSocket(base);
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          ws.close();
          resolve({
            reachable: false,
            engine,
            url: base,
            message: `Timed out connecting to Termux WebSocket at ${base}. Ensure your bridge script is running inside Termux.`,
            latencyMs: Math.round(performance.now() - start),
          });
        }, 2000);
        ws.onopen = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          ws.close();
          resolve({
            reachable: true,
            engine,
            url: base,
            message: `Connected to Termux WebSocket bridge (${Math.round(performance.now() - start)} ms).`,
            latencyMs: Math.round(performance.now() - start),
          });
        };
        ws.onerror = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve({
            reachable: false,
            engine,
            url: base,
            message: `No Termux WebSocket bridge responding at ${base}. Start it locally and try again.`,
            latencyMs: Math.round(performance.now() - start),
          });
        };
      } catch (err) {
        resolve({
          reachable: false,
          engine,
          url: base,
          message: `Invalid WebSocket URL (${base}): ${err instanceof Error ? err.message : String(err)}`,
          latencyMs: 0,
        });
      }
    });
  }

  const probeUrl =
    engine === 'ollama'
      ? `${base}/api/tags`
      : engine === 'llamacpp'
      ? `${base}/health`
      : `${base}/v1/models`;

  const start = performance.now();
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2200);
    const res = await fetch(probeUrl, { signal: controller.signal });
    window.clearTimeout(timer);
    const latencyMs = Math.round(performance.now() - start);
    if (res.ok) {
      return {
        reachable: true,
        engine,
        url: probeUrl,
        message: `Connected to ${engine} daemon (${latencyMs} ms).`,
        latencyMs,
      };
    }
    return {
      reachable: false,
      engine,
      url: probeUrl,
      message: `${engine} responded with HTTP ${res.status}. Verify CORS headers (OLLAMA_ORIGINS="*" for Ollama).`,
      latencyMs,
    };
  } catch {
    return {
      reachable: false,
      engine,
      url: probeUrl,
      message: `No local ${engine} server detected at ${probeUrl}. Start your local model server and retry.`,
      latencyMs: Math.round(performance.now() - start),
    };
  }
}

export interface GenerateReplyParams {
  userPrompt: string;
  history: ChatMessage[];
  model: LocalModel;
  activeProject: WorkspaceProject | null;
  settings: WorkspaceSettings;
  attachments?: MessageAttachment[];
  signal?: AbortSignal;
  onChunk: (partial: string) => void;
}

export interface GeneratedReply {
  content: string;
  runtimePromptPreview: string;
  errorState?: {
    engine: BackendEngine;
    url: string;
    detail: string;
    guideSteps: string[];
  };
}

/**
 * Strictly local-only streaming inference — ZERO mock placeholders, ZERO cloud AI.
 * Supports Ollama (/api/chat NDJSON), llama.cpp (/v1/chat/completions SSE),
 * LocalAI (/v1/chat/completions SSE), and Termux WebSocket bridge.
 */
export async function generateLocalReply(
  params: GenerateReplyParams
): Promise<GeneratedReply> {
  const { userPrompt, history, model, activeProject, settings, signal, onChunk } =
    params;

  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const runtimePromptPreview = buildRuntimeSystemPrompt(model, activeProject, {
    outputLength: settings.outputLength,
    customLengthNote: settings.customLengthNote,
    personaInstruction: settings.personaInstruction,
    isOnline,
  });
  const rollingHistory = selectRollingWindow(history, model.config.rollingMessages);
  const messagesPayload = [
    { role: 'system', content: runtimePromptPreview },
    ...rollingHistory
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: userPrompt },
  ];

  const base = getEngineBaseUrl(settings);
  const guide = getModelSetupGuide(model);

  const makeFailure = (url: string, detail: string): GeneratedReply => ({
    content: '',
    runtimePromptPreview,
    errorState: {
      engine: settings.backendEngine,
      url,
      detail,
      guideSteps: [
        settings.backendEngine === 'ollama'
          ? `Start Ollama with CORS enabled:\n${guide.ollamaPullCmd}`
          : settings.backendEngine === 'llamacpp'
          ? `Start llama.cpp server:\n${guide.llamaServerCmd}`
          : settings.backendEngine === 'localai'
          ? `Start LocalAI bound to 127.0.0.1:8081 and confirm GET ${base}/v1/models returns JSON.`
          : `Run your Termux WebSocket bridge bound to ${base} with termux-wake-lock enabled.`,
        ...guide.troubleshooting,
      ],
    },
  });

  if (settings.backendEngine === 'termux-ws') {
    return await new Promise<GeneratedReply>((resolve) => {
      let acc = '';
      let done = false;
      try {
        const ws = new WebSocket(base);
        const abortHandler = () => {
          if (done) return;
          done = true;
          ws.close();
          resolve({ content: acc, runtimePromptPreview });
        };
        signal?.addEventListener('abort', abortHandler, { once: true });

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'chat',
              model: model.id,
              messages: messagesPayload,
              options: {
                temperature: model.config.temperature,
                top_p: model.config.topP,
              },
            })
          );
        };
        ws.onmessage = (evt) => {
          if (done) return;
          try {
            const data = JSON.parse(String(evt.data)) as {
              token?: string;
              content?: string;
              done?: boolean;
              error?: string;
            };
            if (data.error) {
              done = true;
              ws.close();
              resolve(makeFailure(base, data.error));
              return;
            }
            const chunk = data.token ?? data.content ?? '';
            if (chunk) {
              acc += chunk;
              onChunk(acc);
            }
            if (data.done) {
              done = true;
              ws.close();
              resolve({ content: acc, runtimePromptPreview });
            }
          } catch {
            acc += String(evt.data);
            onChunk(acc);
          }
        };
        ws.onerror = () => {
          if (done) return;
          done = true;
          resolve(
            makeFailure(
              base,
              `Could not connect to Termux WebSocket bridge at ${base}. No placeholder response generated.`
            )
          );
        };
        ws.onclose = () => {
          if (done) return;
          done = true;
          if (acc) resolve({ content: acc, runtimePromptPreview });
          else {
            resolve(
              makeFailure(base, `Termux WebSocket closed before streaming tokens from ${base}.`)
            );
          }
        };
      } catch (err) {
        resolve(
          makeFailure(
            base,
            `Failed to open WebSocket (${base}): ${err instanceof Error ? err.message : String(err)}`
          )
        );
      }
    });
  }

  // Ollama native NDJSON streaming
  if (settings.backendEngine === 'ollama') {
    const endpoint = `${base}/api/chat`;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model: model.id,
          stream: true,
          options: {
            temperature: model.config.temperature,
            top_p: model.config.topP,
            num_ctx: model.config.contextLength,
          },
          messages: messagesPayload,
        }),
      });

      if (!response.ok || !response.body) {
        const bodyText = await response.text().catch(() => '');
        return makeFailure(
          endpoint,
          `Ollama returned HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 220)}` : '.'}`
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let full = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as {
              message?: { content?: string };
              error?: string;
            };
            if (parsed.error) return makeFailure(endpoint, parsed.error);
            const delta = parsed.message?.content ?? '';
            if (delta) {
              full += delta;
              onChunk(full);
            }
          } catch {
            // ignore partial JSON line
          }
        }
      }
      if (!full.trim()) {
        return makeFailure(endpoint, 'Ollama closed the stream without returning any tokens.');
      }
      return { content: full, runtimePromptPreview };
    } catch (err) {
      if (signal?.aborted) return { content: '', runtimePromptPreview };
      return makeFailure(
        endpoint,
        `Could not reach local Ollama server at ${endpoint}. (${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  // OpenAI-compatible SSE streaming for llama.cpp / LocalAI
  const endpoint = `${base}/v1/chat/completions`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: model.id,
        stream: true,
        temperature: model.config.temperature,
        top_p: model.config.topP,
        messages: messagesPayload,
      }),
    });

    if (!response.ok || !response.body) {
      const bodyText = await response.text().catch(() => '');
      return makeFailure(
        endpoint,
        `${settings.backendEngine} returned HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 220)}` : '.'}`
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
          };
          const delta =
            parsed.choices?.[0]?.delta?.content ??
            parsed.choices?.[0]?.message?.content ??
            '';
          if (delta) {
            full += delta;
            onChunk(full);
          }
        } catch {
          // ignore malformed chunk
        }
      }
    }
    if (!full.trim()) {
      return makeFailure(endpoint, `${settings.backendEngine} returned an empty stream.`);
    }
    return { content: full, runtimePromptPreview };
  } catch (err) {
    if (signal?.aborted) return { content: '', runtimePromptPreview };
    return makeFailure(
      endpoint,
      `Could not reach local ${settings.backendEngine} server at ${endpoint}. (${err instanceof Error ? err.message : String(err)})`
    );
  }
}

export function executeTerminalCommand(
  rawCommand: string,
  context: {
    model: LocalModel;
    installedModels: LocalModel[];
    project: WorkspaceProject | null;
    settings: WorkspaceSettings;
  }
): { lines: string[]; isError?: boolean; clear?: boolean } {
  const cmd = rawCommand.trim();
  if (!cmd) return { lines: [] };

  if (!context.model.config.permissions.shellExecution && cmd !== 'help' && cmd !== 'clear') {
    return {
      isError: true,
      lines: [
        `Permission denied: Shell Execution is disabled for ${context.model.name}.`,
        'Enable it in Model Hub → Configure Model → Tool Permissions.',
      ],
    };
  }

  const lower = cmd.toLowerCase();
  if (lower === 'clear') {
    return { lines: [], clear: true };
  }
  if (lower === 'help') {
    return {
      lines: [
        'LapseAI local shell commands:',
        '  status          Show active local engine binding and permissions',
        '  ollama list     List cataloged local GGUF/safetensors weights',
        '  ls / ls -la     List files in the active workspace project',
        '  cat <file>      Print contents summary of a project file',
        '  termux-info     Display Android ARM64 compatibility summary',
        '  pwd             Show active sandbox directory',
        '  clear           Clear terminal buffer',
      ],
    };
  }
  if (lower === 'pwd') {
    const slug = (context.project?.name ?? 'workspace').toLowerCase().replace(/\s+/g, '-');
    return { lines: [`/home/local/lapse-projects/${slug}`] };
  }
  if (lower === 'status') {
    return {
      lines: [
        `Engine:       ${context.settings.backendEngine} (${getEngineBaseUrl(context.settings)})`,
        `Active model: ${context.model.name} [${context.model.config.quantization}]`,
        `Context:      ${context.model.config.contextLength.toLocaleString()} tokens (rolling ≥ ${Math.max(20, context.model.config.rollingMessages)})`,
        `Output len:   ${context.settings.outputLength}`,
        `Max steps:    ${context.settings.maxAgentSteps}`,
        `Online check: ${context.settings.onlineUpdateCheck ? 'OPT-IN ENABLED' : 'OFFLINE (strict)'}`,
      ],
    };
  }
  if (lower === 'ollama list' || lower === 'models') {
    return {
      lines: [
        'NAME                          SIZE     QUANT     FORMAT',
        ...context.installedModels.map((m) => {
          const name = m.id.padEnd(29, ' ').slice(0, 29);
          const size = `${m.sizeGB} GB`.padEnd(8, ' ');
          const quant = m.config.quantization.padEnd(9, ' ');
          return `${name} ${size} ${quant} ${m.format}`;
        }),
      ],
    };
  }
  if (lower === 'ls' || lower === 'ls -la') {
    if (!context.project) return { lines: ['(no active project selected)'] };
    return {
      lines: context.project.files.map(
        (f) => `-rw-r--r--  1 local local  ${String(f.content.length).padStart(6, ' ')}  ${f.path}`
      ),
    };
  }
  if (lower.startsWith('cat ')) {
    const fileName = cmd.slice(4).trim();
    const match = context.project?.files.find((f) => f.path === fileName);
    if (!match) return { isError: true, lines: [`cat: ${fileName}: No such file in active project`] };
    return { lines: match.content.split('\n').slice(0, 24) };
  }
  if (lower === 'termux-info') {
    return {
      lines: [
        `Termux Bridge:  ${context.settings.termuxWsUrl}`,
        'Architecture:   aarch64 / NEON FP16 compatible',
        'Recommended:    Llama 3.2 3B Instruct (Q4_K_M) or Qwen 2.5 3B',
        'Start guide:    Open Model Hub → click any model → Termux Setup Guide',
      ],
    };
  }
  if (lower.startsWith('echo ')) {
    return { lines: [cmd.slice(5)] };
  }
  return {
    lines: [
      `Unknown command: ${cmd}. Use the XP Container Terminal for full POSIX/fsh shell execution.`,
    ],
  };
}
