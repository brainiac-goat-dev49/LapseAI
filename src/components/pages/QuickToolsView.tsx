import React, { useMemo, useRef, useState } from 'react';
import {
  Code2,
  Copy,
  FileText,
  Image as ImageIcon,
  Mic,
  MicOff,
  PanelLeft,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import {
  evaluateRegex,
  formatRelativeTime,
  summarizeDocumentOffline,
} from '../../utils/workspaceLogic';
import { startSpeechCapture, type SpeechSession } from '../../utils/voice';
import { Button, CustomSelect, Slider, TextArea, TextInput } from '../ui/Primitives';

type ToolTab = 'stt' | 'image' | 'summarizer' | 'regex';

export const QuickToolsView: React.FC = () => {
  const {
    models,
    transcripts,
    addTranscript,
    deleteTranscript,
    generatedAssets,
    generateOfflineImage,
    deleteGeneratedAsset,
    sidebarOpen,
    setSidebarOpen,
    pushToast,
  } = useWorkspaceStore();

  const [tab, setTab] = useState<ToolTab>('stt');

  // STT State
  const sttModels = models.filter((m) => m.category === 'stt');
  const [sttModelId, setSttModelId] = useState(sttModels[0]?.id ?? 'whisper-large-v3-turbo');
  const [recording, setRecording] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const recordStartRef = useRef<number>(0);
  const speechRef = useRef<SpeechSession | null>(null);

  // Image Studio State
  const imgModels = models.filter((m) => m.category === 'image');
  const [imgModelId, setImgModelId] = useState(imgModels[0]?.id ?? 'flux-1-schnell');
  const [prompt, setPrompt] = useState(
    'Minimalist matte black local AI workstation on a dark basalt desk, soft diffused side lighting, industrial design photography'
  );
  const [negativePrompt, setNegativePrompt] = useState('watermark, text, blurry, oversaturated');
  const [steps, setSteps] = useState(4);
  const [cfg, setCfg] = useState(1.5);
  const [aspect, setAspect] = useState('1024x768');
  const [rendering, setRendering] = useState(false);

  // Summarizer State
  const [docInput, setDocInput] = useState(
    'Local-first AI workspaces run inference models directly on localhost hardware without forwarding prompts to external cloud servers. Quantized GGUF checkpoints shrink 7B and 14B models so laptops and Android phones running Termux can generate text rapidly in limited RAM. Built-in IndexedDB vaults preserve chats, container files, and voice models across sessions with optional AES-256-GCM encrypted backups.'
  );
  const [maxSentences, setMaxSentences] = useState(2);
  const summary = useMemo(
    () => summarizeDocumentOffline(docInput, maxSentences),
    [docInput, maxSentences]
  );

  // Regex Playground State
  const [pattern, setPattern] = useState('127\\.0\\.0\\.1:(\\d+)');
  const [flags, setFlags] = useState('g');
  const [sampleText, setSampleText] = useState(
    'Ollama: http://127.0.0.1:11434\nllama.cpp: http://127.0.0.1:8080\nTermux WS: ws://127.0.0.1:8765'
  );
  const regexResult = useMemo(
    () => evaluateRegex(pattern, flags, sampleText),
    [pattern, flags, sampleText]
  );

  const toggleRecording = () => {
    if (recording) {
      speechRef.current?.stop();
      setRecording(false);
      const duration = Math.max(0.5, (Date.now() - recordStartRef.current) / 1000);
      const finalText = liveTranscript.trim();
      if (!finalText) {
        pushToast('No speech captured', 'Speak clearly into your microphone and try again.', 'warning');
        setLiveTranscript('');
        return;
      }
      addTranscript(finalText, duration, sttModelId);
      setLiveTranscript('');
      return;
    }

    recordStartRef.current = Date.now();
    const session = startSpeechCapture({
      onTranscript: (text) => setLiveTranscript(text),
      onError: (msg) => {
        pushToast('Speech capture error', msg, 'warning');
        setRecording(false);
      },
      onEnd: () => setRecording(false),
    });
    if (!session) {
      pushToast(
        'Voice recognition unavailable',
        'Your browser does not provide SpeechRecognition. Type notes directly or connect a local whisper.cpp endpoint.',
        'warning'
      );
      return;
    }
    speechRef.current = session;
    setRecording(true);
  };

  const handleRenderImage = async () => {
    if (!prompt.trim() || rendering) return;
    setRendering(true);
    const [w, h] = aspect.split('x').map(Number);
    await generateOfflineImage({
      prompt: prompt.trim(),
      negativePrompt,
      modelId: imgModelId,
      width: w || 1024,
      height: h || 768,
      steps,
      cfg,
    });
    setRendering(false);
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
      <header className="sticky top-0 z-20 h-[calc(3.5rem+env(safe-area-inset-top))] px-4 sm:px-6 border-b border-line bg-surface/95 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-2.5">
          {!sidebarOpen && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open sidebar"
              onClick={() => setSidebarOpen(true)}
              className="h-8 w-8"
            >
              <PanelLeft className="w-4 h-4" />
            </Button>
          )}
          <h1 className="text-sm font-semibold text-ink">Quick Tools</h1>
        </div>

        <div className="flex items-center gap-1 p-1 bg-canvas border border-line rounded-xl overflow-x-auto">
          {(
            [
              { id: 'stt', label: 'Voice-to-Text', icon: Mic },
              { id: 'image', label: 'Image Studio', icon: ImageIcon },
              { id: 'summarizer', label: 'Summarizer', icon: FileText },
              { id: 'regex', label: 'Regex Lab', icon: Code2 },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === id
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="max-w-5xl mx-auto">
          {tab === 'stt' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-line bg-surface p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-ink">Offline Voice Transcriber</h2>
                    <p className="text-xs text-ink-muted mt-1">
                      Capture hands-free audio locally using Web Speech or your paired whisper.cpp checkpoint.
                    </p>
                  </div>
                  <CustomSelect
                    value={sttModelId}
                    ariaLabel="Select STT model"
                    options={sttModels.map((m) => ({
                      value: m.id,
                      label: m.name,
                      description: `${m.sizeGB} GB · ${m.speedHint}`,
                    }))}
                    onChange={setSttModelId}
                    className="w-60"
                  />
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-4 p-5 rounded-xl border border-line bg-canvas">
                  <Button
                    variant={recording ? 'danger' : 'primary'}
                    size="lg"
                    onClick={toggleRecording}
                  >
                    {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                    <span>{recording ? 'Stop & Save Transcript' : 'Start Local Recording'}</span>
                  </Button>
                  <p className="text-sm text-ink-secondary flex-1 leading-relaxed">
                    {liveTranscript || 'Ready to transcribe. Audio never leaves this device.'}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-medium text-ink-muted px-1">
                  Saved Transcripts ({transcripts.length})
                </h3>
                {transcripts.length === 0 ? (
                  <p className="text-sm text-ink-muted p-6 rounded-xl border border-line bg-surface text-center">
                    No transcripts recorded yet.
                  </p>
                ) : (
                  <div className="divide-y divide-line rounded-2xl border border-line bg-surface overflow-hidden">
                    {transcripts.map((item) => (
                      <div key={item.id} className="p-4 flex items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm text-ink leading-relaxed">{item.text}</p>
                          <p className="text-xs font-mono text-ink-muted tabular-nums">
                            {item.modelId} · {item.durationSec.toFixed(1)}s · {formatRelativeTime(item.createdAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Copy transcript"
                            onClick={() => {
                              void navigator.clipboard.writeText(item.text);
                              pushToast('Copied transcript', undefined, 'success');
                            }}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Delete transcript"
                            onClick={() => deleteTranscript(item.id)}
                            className="hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'image' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 rounded-2xl border border-line bg-surface p-5 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-ink">Offline Image Studio</h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Ready for local ComfyUI / Stable Diffusion WebUI / FLUX endpoints.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-ink-secondary">Diffusion Model</span>
                  <CustomSelect
                    value={imgModelId}
                    options={imgModels.map((m) => ({
                      value: m.id,
                      label: m.name,
                      description: `${m.sizeGB} GB · ${m.speedHint}`,
                    }))}
                    onChange={setImgModelId}
                  />
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-ink-secondary">Prompt</span>
                  <TextArea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-ink-secondary">Negative Prompt</span>
                  <TextInput
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <Slider label="Steps" value={steps} min={1} max={30} step={1} onChange={setSteps} />
                  <Slider label="CFG" value={cfg} min={1} max={12} step={0.5} onChange={setCfg} />
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-ink-secondary">Resolution</span>
                  <CustomSelect
                    value={aspect}
                    options={[
                      { value: '1024x768', label: '1024 × 768 (4:3)' },
                      { value: '1024x1024', label: '1024 × 1024 (1:1)' },
                      { value: '1280x720', label: '1280 × 720 (16:9)' },
                    ]}
                    onChange={setAspect}
                  />
                </div>

                <Button
                  variant="primary"
                  className="w-full"
                  disabled={rendering || !prompt.trim()}
                  onClick={() => void handleRenderImage()}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{rendering ? 'Synthesizing locally…' : 'Generate Image'}</span>
                </Button>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {generatedAssets.map((asset) => (
                  <figure
                    key={asset.id}
                    className="rounded-2xl border border-line bg-surface overflow-hidden flex flex-col"
                  >
                    <div className="aspect-[4/3] bg-canvas overflow-hidden">
                      <img
                        src={asset.imageUrl}
                        alt={asset.prompt}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <figcaption className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                      <p className="text-xs text-ink-secondary line-clamp-2 leading-relaxed">
                        {asset.prompt}
                      </p>
                      <div className="flex items-center justify-between text-[11px] font-mono text-ink-muted tabular-nums">
                        <span>{asset.width}×{asset.height} · seed {asset.seed}</span>
                        <button
                          type="button"
                          aria-label="Delete generated image"
                          onClick={() => deleteGeneratedAsset(asset.id)}
                          className="hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}

          {tab === 'summarizer' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-ink">Source Document</h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Pure offline extractive summarizer — zero token cost, instant execution.
                  </p>
                </div>
                <TextArea
                  rows={9}
                  value={docInput}
                  onChange={(e) => setDocInput(e.target.value)}
                  placeholder="Paste notes, research paragraphs, or logs here..."
                />
                <Slider
                  label="Summary Sentences"
                  value={maxSentences}
                  min={1}
                  max={6}
                  step={1}
                  onChange={setMaxSentences}
                />
              </div>

              <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-ink">Extractive Summary</h2>
                  <span className="text-xs font-mono text-ink-muted tabular-nums">
                    {summary.wordCount} words · ~{summary.readingTimeMin}m read
                  </span>
                </div>

                {summary.keySentences.length === 0 ? (
                  <p className="text-sm text-ink-muted">Paste text on the left to extract key points.</p>
                ) : (
                  <ul className="space-y-3">
                    {summary.keySentences.map((sentence, idx) => (
                      <li
                        key={idx}
                        className="p-3.5 rounded-xl bg-canvas border border-line text-sm text-ink leading-relaxed"
                      >
                        {sentence}
                      </li>
                    ))}
                  </ul>
                )}

                {summary.topKeywords.length > 0 && (
                  <div className="pt-3 border-t border-line">
                    <p className="text-xs text-ink-muted mb-1.5">Key terms</p>
                    <p className="text-xs font-mono text-ink-secondary">
                      {summary.topKeywords.join(' · ')}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'regex' && (
            <div className="rounded-2xl border border-line bg-surface p-5 space-y-5">
              <div>
                <h2 className="text-base font-semibold text-ink">Offline Regex & Match Playground</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Validate regular expressions and inspect capture groups without leaving LapseAI.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <label className="sm:col-span-9 space-y-1">
                  <span className="text-xs font-medium text-ink-secondary">Pattern</span>
                  <TextInput
                    value={pattern}
                    onChange={(e) => setPattern(e.target.value)}
                    className="font-mono"
                    placeholder="e.g. (127\.0\.0\.1):(\d+)"
                  />
                </label>
                <label className="sm:col-span-3 space-y-1">
                  <span className="text-xs font-medium text-ink-secondary">Flags</span>
                  <TextInput
                    value={flags}
                    onChange={(e) => setFlags(e.target.value)}
                    className="font-mono"
                    placeholder="gi"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Test Input</span>
                <TextArea
                  rows={5}
                  value={sampleText}
                  onChange={(e) => setSampleText(e.target.value)}
                  className="font-mono text-xs"
                />
              </label>

              {!regexResult.valid ? (
                <p className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs font-mono text-rose-500">
                  {regexResult.error}
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>Matches</span>
                    <span className="font-mono tabular-nums">{regexResult.matches.length} found</span>
                  </div>
                  <div className="divide-y divide-line rounded-xl border border-line bg-canvas overflow-hidden">
                    {regexResult.matches.length === 0 ? (
                      <p className="p-3.5 text-xs text-ink-muted">No matches in test input.</p>
                    ) : (
                      regexResult.matches.map((m, idx) => (
                        <div
                          key={`${m.index}-${idx}`}
                          className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
                        >
                          <span className="text-accent font-medium">{m.match}</span>
                          <span className="text-ink-muted tabular-nums">
                            index {m.index}
                            {m.groups.length > 0 ? ` · groups: [${m.groups.join(', ')}]` : ''}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
