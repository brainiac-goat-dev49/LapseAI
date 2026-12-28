import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectEnvironmentInfo,
  getModelSetupGuide,
  groupTurns,
  isPrivateOrLoopbackIp,
  parseToolCalls,
  repairJson,
  stripToolBlocks,
  validateCloudinary3Vars,
  validateProxyUrl,
  xpDesktopIcon,
  xpIconFor,
} from './lapseLogic.ts';
import type { ChatMessage, LocalModel } from '../types/workspace.ts';

test('repairJson fixes comments, trailing commas, unquoted keys, and missing braces', () => {
  const broken = `// comment\n{ tool: 'container', action: 'exec', cmd: 'ls',`;
  const repaired = repairJson(broken);
  const parsed = JSON.parse(repaired);
  assert.equal(parsed.tool, 'container');
  assert.equal(parsed.action, 'exec');
  assert.equal(parsed.cmd, 'ls');
});

test('parseToolCalls extracts fenced tool blocks and stripToolBlocks cleans prose', () => {
  const text = `Checking files now.\n\`\`\`tool\n{ "tool": "container", "action": "exec", "cmd": "pwd" }\n\`\`\`\nDone.`;
  const calls = parseToolCalls(text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tool, 'container');
  assert.equal(calls[0].args.cmd, 'pwd');
  assert.equal(stripToolBlocks(text), 'Checking files now.\n\nDone.');
});

test('groupTurns merges consecutive assistant/tool messages into one turn', () => {
  const mk = (id: string, role: 'user' | 'assistant'): ChatMessage => ({
    id,
    role,
    content: id,
    createdAt: Date.now(),
  });
  const turns = groupTurns([mk('u1', 'user'), mk('a1', 'assistant'), mk('a2', 'assistant'), mk('u2', 'user')]);
  assert.equal(turns.length, 3);
  assert.equal(turns[1].role, 'assistant');
  assert.equal(turns[1].messages.length, 2);
});

test('detectEnvironmentInfo classifies desktop, tablet, and mobile Termux layouts', () => {
  const desk = detectEnvironmentInfo({
    width: 1440,
    height: 900,
    coarsePointer: false,
    maxTouchPoints: 0,
    standalonePwa: false,
    fullscreenSupported: true,
    userAgent: 'Mozilla/5.0 X11; Linux x86_64',
  });
  assert.equal(desk.deviceClass, 'desktop');
  assert.equal(desk.recommendedLayout, 'windowed');

  const phone = detectEnvironmentInfo({
    width: 390,
    height: 844,
    coarsePointer: true,
    maxTouchPoints: 5,
    standalonePwa: true,
    fullscreenSupported: false,
    userAgent: 'Mozilla/5.0 (Linux; Android 14)',
  });
  assert.equal(phone.deviceClass, 'mobile-termux');
  assert.equal(phone.recommendedLayout, 'maximized');
  assert.equal(phone.isTermuxLikely, true);
});

test('validateCloudinary3Vars requires Cloud Name, API Key, and API Secret', () => {
  assert.equal(validateCloudinary3Vars({ cloudName: '', apiKey: '', apiSecret: '' }).valid, false);
  assert.equal(validateCloudinary3Vars({ cloudName: 'my-cloud', apiKey: '123', apiSecret: '' }).valid, false);
  assert.equal(validateCloudinary3Vars({ cloudName: 'my-cloud', apiKey: '12345', apiSecret: 'shh' }).valid, true);
});

test('SSRF guards block loopback, RFC1918, link-local, and non-http URLs', () => {
  assert.equal(isPrivateOrLoopbackIp('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackIp('10.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackIp('192.168.1.5'), true);
  assert.equal(isPrivateOrLoopbackIp('169.254.169.254'), true);
  assert.equal(isPrivateOrLoopbackIp('93.184.216.34'), false);
  assert.equal(validateProxyUrl('http://127.0.0.1:3000').ok, false);
  assert.equal(validateProxyUrl('http://localhost:11434/api/tags').ok, false);
  assert.equal(validateProxyUrl('file:///etc/passwd').ok, false);
  assert.equal(validateProxyUrl('https://example.com').ok, true);
});

test('xpIconFor and xpDesktopIcon return imported XP bitmap paths with sized variants', () => {
  assert.equal(xpIconFor('editor', 16), '/src/xp-assets/icons/sizes/notepad_pad_16.png');
  assert.equal(xpIconFor('terminal', 48), '/src/xp-assets/icons/sizes/cmd_exe_48.png');
  assert.equal(xpDesktopIcon('folder', 16), '/src/xp-assets/icons/shell32_4.png');
  assert.equal(xpDesktopIcon('computer', 32), '/src/xp-assets/icons/shell32_16.png');
});

test('getModelSetupGuide returns real Ollama, Termux build, and llama-server commands', () => {
  const sample: LocalModel = {
    id: 'qwen-2.5-3b',
    name: 'Qwen 2.5 3B Instruct',
    family: 'Qwen',
    parameters: '3B',
    category: 'llm',
    format: 'GGUF',
    sizeGB: 2.0,
    ramRequiredGB: 4,
    contextWindow: 32768,
    quantization: 'Q4_K_M',
    repoId: 'Qwen/Qwen2.5-3B-Instruct-GGUF',
    description: 'Fast model',
    supportsVision: false,
    supportsAudio: false,
    supportsTools: true,
    termuxFriendly: true,
    speedHint: 'Fast',
    installed: true,
    config: {
      systemInstruction: '',
      temperature: 0.7,
      topP: 0.9,
      contextLength: 8192,
      rollingMessages: 24,
      quantization: 'Q4_K_M',
      permissions: {
        shellExecution: true,
        fileReadWrite: true,
        packageInstall: true,
        devServer: true,
        webUpdateCheck: false,
      },
    },
  };
  const guide = getModelSetupGuide(sample);
  assert.ok(guide.ollamaPullCmd.includes('ollama pull'));
  assert.ok(guide.termuxBuildCmd.includes('termux-wake-lock'));
  assert.ok(guide.llamaServerCmd.includes('llama-server'));
  assert.ok(guide.hfDownloadCmd.includes('Qwen/Qwen2.5-3B-Instruct-GGUF'));
  assert.ok(guide.troubleshooting.length >= 3);
});
