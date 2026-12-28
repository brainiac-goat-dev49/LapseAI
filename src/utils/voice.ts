/**
 * Offline voice pipeline helpers wrapping local Web Speech APIs
 * gated on an active downloaded voice model profile.
 */

export interface VoiceModelProfile {
  id: string;
  label: string;
  sizeMB: number;
  pitch: number;
  rateMultiplier: number;
  preferredVoiceHints: string[];
}

export const VOICE_MODEL_PROFILES: Record<string, VoiceModelProfile> = {
  'piper-en-ryan-medium': {
    id: 'piper-en-ryan-medium',
    label: 'Piper Ryan Medium',
    sizeMB: 60,
    pitch: 0.94,
    rateMultiplier: 1.0,
    preferredVoiceHints: ['ryan', 'daniel', 'alex', 'david', 'english', 'en-us'],
  },
  'piper-en-lessac-high': {
    id: 'piper-en-lessac-high',
    label: 'Piper Lessac High',
    sizeMB: 110,
    pitch: 1.04,
    rateMultiplier: 1.02,
    preferredVoiceHints: ['samantha', 'victoria', 'zira', 'karen', 'aria', 'en-us'],
  },
  'kokoro-82m': {
    id: 'kokoro-82m',
    label: 'Kokoro 82M',
    sizeMB: 320,
    pitch: 1.0,
    rateMultiplier: 0.98,
    preferredVoiceHints: ['natural', 'google us english', 'samantha', 'aria', 'en-'],
  },
  'f5-tts-base': {
    id: 'f5-tts-base',
    label: 'F5-TTS Base',
    sizeMB: 1200,
    pitch: 0.98,
    rateMultiplier: 0.96,
    preferredVoiceHints: ['google uk english', 'daniel', 'moira', 'en-gb', 'en-'],
  },
};

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition
  );
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function getAvailableVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  return window.speechSynthesis.getVoices();
}

function pickVoiceForProfile(
  profile: VoiceModelProfile,
  explicitURI?: string
): SpeechSynthesisVoice | undefined {
  const voices = getAvailableVoices();
  if (voices.length === 0) return undefined;
  if (explicitURI) {
    const exact = voices.find((v) => v.voiceURI === explicitURI);
    if (exact) return exact;
  }
  for (const hint of profile.preferredVoiceHints) {
    const found = voices.find(
      (v) =>
        v.name.toLowerCase().includes(hint) ||
        v.lang.toLowerCase().includes(hint)
    );
    if (found) return found;
  }
  return voices.find((v) => v.lang.toLowerCase().startsWith('en')) ?? voices[0];
}

export interface SpeakResult {
  ok: boolean;
  reason?: 'no-voice-model' | 'unsupported' | 'empty';
  message?: string;
}

export function speakWithVoiceModel(
  text: string,
  options: {
    activeVoiceModelId: string | null;
    downloadedVoiceModelIds: string[];
    rate?: number;
    voiceURI?: string;
    onEnd?: () => void;
  }
): SpeakResult {
  if (
    !options.activeVoiceModelId ||
    !options.downloadedVoiceModelIds.includes(options.activeVoiceModelId)
  ) {
    return {
      ok: false,
      reason: 'no-voice-model',
      message: 'Download and activate a small voice model first (e.g., Piper Ryan Medium · 60 MB) to give your AI a voice.',
    };
  }
  if (!isSpeechSynthesisSupported()) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'This browser does not support offline speech synthesis.',
    };
  }

  const plain = text
    .replace(/```[\s\S]*?```/g, ' Code or chart omitted. ')
    .replace(/\$+[^$]+\$+/g, ' formula ')
    .replace(/[#*_`>~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) {
    return {
      ok: false,
      reason: 'empty',
      message: 'Nothing readable to speak in this message.',
    };
  }

  const profile =
    VOICE_MODEL_PROFILES[options.activeVoiceModelId] ??
    VOICE_MODEL_PROFILES['piper-en-ryan-medium'];

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(plain.slice(0, 1400));
  utterance.rate = Math.min(2, Math.max(0.5, (options.rate ?? 1.0) * profile.rateMultiplier));
  utterance.pitch = profile.pitch;
  const chosenVoice = pickVoiceForProfile(profile, options.voiceURI);
  if (chosenVoice) {
    utterance.voice = chosenVoice;
  }
  utterance.onend = () => options.onEnd?.();
  utterance.onerror = () => options.onEnd?.();
  window.speechSynthesis.speak(utterance);
  return { ok: true };
}

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    window.speechSynthesis.cancel();
  }
}

export interface SpeechSession {
  stop: () => void;
}

export function startSpeechCapture(callbacks: {
  onTranscript: (text: string, isFinal: boolean) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): SpeechSession | null {
  if (!isSpeechRecognitionSupported()) return null;
  const Ctor = ((window as unknown as Record<string, unknown>).SpeechRecognition ||
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as new () => {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: ((e: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
    onerror: ((e: { error: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
  };

  const recognition = new Ctor();
  recognition.lang = 'en-US';
  recognition.interimResults = true;
  recognition.continuous = false;

  recognition.onresult = (event) => {
    let combined = '';
    let isFinal = false;
    for (let i = 0; i < event.results.length; i += 1) {
      combined += event.results[i][0].transcript;
      if (event.results[i].isFinal) isFinal = true;
    }
    callbacks.onTranscript(combined.trim(), isFinal);
  };
  recognition.onerror = (event) => callbacks.onError(event.error || 'Voice capture failed');
  recognition.onend = () => callbacks.onEnd();
  recognition.start();

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // already stopped
      }
    },
  };
}
