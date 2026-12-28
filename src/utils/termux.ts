/**
 * Termux helper for installing and running external local AI runtimes
 * around the main LapseAI app on Android.
 * Always recommends F-Droid (never the outdated Play Store build).
 */

export const FDROID_TERMUX_URL = 'https://f-droid.org/packages/com.termux/';

export const TERMUX_INTENT_URL =
  'intent://com.termux/#Intent;package=com.termux;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end';

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent);
}

export function isOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine;
}

export async function copyTermuxCommand(command: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(command);
    return true;
  } catch {
    return false;
  }
}

export interface TermuxLaunchResult {
  copied: boolean;
  attemptedLaunch: boolean;
  fdroidUrl: string;
  message: string;
}

/**
 * Copies the requested Termux command to clipboard and, on Android,
 * attempts to open Termux via an Android intent. Always returns the
 * F-Droid install link so users can install Termux if it is missing.
 */
export async function launchOrCopyTermux(command: string): Promise<TermuxLaunchResult> {
  const copied = await copyTermuxCommand(command);
  const android = isAndroidDevice();

  if (android && typeof document !== 'undefined') {
    const link = document.createElement('a');
    link.href = TERMUX_INTENT_URL;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    try {
      link.click();
    } catch {
      // Browsers that block intent links still have the command copied
    } finally {
      document.body.removeChild(link);
    }
    return {
      copied,
      attemptedLaunch: true,
      fdroidUrl: FDROID_TERMUX_URL,
      message: copied
        ? 'Command copied. Opening Termux — if it is not installed, get it from F-Droid.'
        : 'Opening Termux — if it is not installed, get it from F-Droid.',
    };
  }

  return {
    copied,
    attemptedLaunch: false,
    fdroidUrl: FDROID_TERMUX_URL,
    message: copied
      ? 'Command copied. Run it inside Termux (Android: install from F-Droid if missing) or your local terminal.'
      : 'Copy the command and run it inside Termux (Android: install from F-Droid if missing) or your local terminal.',
  };
}

export const TERMUX_BOOTSTRAP_CMD = `pkg update && pkg upgrade -y
pkg install git cmake clang libopenblas curl -y
termux-wake-lock`;

export const TERMUX_OLLAMA_CMD = `termux-wake-lock
export OLLAMA_ORIGINS="http://localhost:3000,http://127.0.0.1:3000"
export OLLAMA_HOST="127.0.0.1:11434"
ollama serve`;

export const TERMUX_LLAMA_CPP_CMD = `pkg update && pkg upgrade -y
pkg install git cmake clang libopenblas -y
termux-wake-lock
git clone https://github.com/ggerganov/llama.cpp
cd llama.cpp && cmake -B build -DGGML_OPENMP=ON
cmake --build build --config Release -j $(nproc)
./build/bin/llama-server -m ~/models/model.gguf --host 127.0.0.1 --port 8080 -c 4096`;
