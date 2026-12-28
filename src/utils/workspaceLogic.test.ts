import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_CATALOG } from '../data/modelCatalog';
import {
  BASE_APP_AWARENESS_CONTEXT,
  buildRuntimeSystemPrompt,
  evaluateRegex,
  filterModels,
  hashLocalPin,
  selectRollingWindow,
  summarizeDocumentOffline,
  verifyLocalPin,
} from './workspaceLogic';
import type { ChatMessage } from '../types/workspace';

test('model catalog contains 50+ curated offline models across all required categories', () => {
  assert.ok(MODEL_CATALOG.length >= 50, `Expected >= 50 models, got ${MODEL_CATALOG.length}`);
  const categories = new Set(MODEL_CATALOG.map((m) => m.category));
  for (const required of ['llm', 'vision', 'code', 'image', 'stt', 'tts']) {
    assert.ok(categories.has(required as never), `Missing category ${required}`);
  }
});

test('runtime system prompt always includes base app awareness, user instructions, and offline status', () => {
  const model = MODEL_CATALOG[0];
  model.config.systemInstruction = 'Respond strictly in terse engineering bullet notes.';
  const prompt = buildRuntimeSystemPrompt(model, null, { isOnline: false });
  assert.ok(prompt.includes(BASE_APP_AWARENESS_CONTEXT));
  assert.ok(prompt.includes('Respond strictly in terse engineering bullet notes.'));
  assert.ok(prompt.includes('OFFLINE'));
});

test('rolling memory window guarantees at least 20 messages', () => {
  const msgs: ChatMessage[] = Array.from({ length: 30 }, (_, i) => ({
    id: `m-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `message ${i}`,
    createdAt: i,
  }));
  const minWindow = selectRollingWindow(msgs, 5);
  assert.equal(minWindow.length, 20);
  assert.equal(minWindow[0].id, 'm-10');

  const largeWindow = selectRollingWindow(msgs, 25);
  assert.equal(largeWindow.length, 25);
  assert.equal(largeWindow[0].id, 'm-5');
});

test('filterModels filters by category, installed state, termux flag, and query', () => {
  const visionModels = filterModels(MODEL_CATALOG, { query: '', category: 'vision' });
  assert.ok(visionModels.length >= 5);
  assert.ok(visionModels.every((m) => m.category === 'vision'));

  const qwenInstalled = filterModels(MODEL_CATALOG, { query: 'qwen', category: 'installed' });
  assert.ok(qwenInstalled.length >= 2);
  assert.ok(qwenInstalled.every((m) => m.installed));

  const termuxStt = filterModels(MODEL_CATALOG, {
    query: 'whisper',
    category: 'stt',
    termuxOnly: true,
  });
  assert.ok(termuxStt.length >= 2);
  assert.ok(termuxStt.every((m) => m.termuxFriendly));
});

test('local PIN hash and verification behave deterministically', () => {
  const hash = hashLocalPin('4829');
  assert.equal(verifyLocalPin('4829', hash), true);
  assert.equal(verifyLocalPin('9999', hash), false);
  assert.equal(verifyLocalPin('1234', 'h_1234'), true);
});

test('offline document summarizer extracts top sentences and keywords', () => {
  const sample =
    'Local AI models run entirely offline on localhost without cloud tracking. ' +
    'Quantization shrinks GGUF weights so laptops and Android Termux phones run fast. ' +
    'Memory budgets depend on parameter count and context length. ' +
    'Quantization preserves strong reasoning while keeping RAM usage modest.';
  const res = summarizeDocumentOffline(sample, 2);
  assert.equal(res.sentenceCount, 4);
  assert.equal(res.keySentences.length, 2);
  assert.ok(res.topKeywords.includes('quantization'));
});

test('regex evaluator handles valid matches and reports syntax errors gracefully', () => {
  const ok = evaluateRegex('127\\.0\\.0\\.1:(\\d+)', 'g', 'Ollama 127.0.0.1:11434 and llama 127.0.0.1:8080');
  assert.equal(ok.valid, true);
  assert.equal(ok.matches.length, 2);
  assert.equal(ok.matches[0].groups[0], '11434');

  const bad = evaluateRegex('[unclosed', 'g', 'test');
  assert.equal(bad.valid, false);
  assert.ok(bad.error);
});
