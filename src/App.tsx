import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useWorkspaceStore } from './store/useWorkspaceStore';
import { Sidebar } from './components/layout/Sidebar';
import { LockScreen } from './components/layout/LockScreen';
import { ChatView } from './components/chat/ChatView';
import { DesktopView } from './components/desktop/DesktopView';
import { ModelHubView } from './components/pages/ModelHubView';
import { QuickToolsView } from './components/pages/QuickToolsView';
import { DocsView } from './components/pages/DocsView';
import { SettingsView } from './components/pages/SettingsView';
import { VaultView } from './components/pages/VaultView';
import { ToastStack } from './components/ui/Toast';
import { OfflineIndicator } from './components/ui/OfflineIndicator';

export default function App() {
  const {
    hydrated,
    hydrate,
    activePage,
    settings,
    appLocked,
    setAppLocked,
    toasts,
    dismissToast,
    createThread,
    setSidebarOpen,
    sidebarOpen,
    triggerSearchFocus,
  } = useWorkspaceStore();

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // Sync theme, accent, and typography CSS variables onto <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.setAttribute('data-accent', settings.accent);

    const fontMap = {
      'dm-sans': '"DM Sans", system-ui, sans-serif',
      'plus-jakarta': '"Plus Jakarta Sans", system-ui, sans-serif',
      'source-serif': '"Source Serif 4", Georgia, serif',
    };
    root.style.setProperty('--active-font', fontMap[settings.fontFamily]);
  }, [settings.theme, settings.accent, settings.fontFamily]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        triggerSearchFocus();
      } else if (key === 'n') {
        e.preventDefault();
        createThread();
      } else if (key === 'b') {
        e.preventDefault();
        setSidebarOpen(!sidebarOpen);
      } else if (e.shiftKey && key === 'l' && settings.appLockEnabled && settings.appPinHash) {
        e.preventDefault();
        setAppLocked(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    createThread,
    setAppLocked,
    setSidebarOpen,
    settings.appLockEnabled,
    settings.appPinHash,
    sidebarOpen,
    triggerSearchFocus,
  ]);

  if (!hydrated) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-canvas text-ink-muted text-sm font-mono">
        Loading local workspace…
      </div>
    );
  }

  return (
    <div className="fixed inset-0 flex overflow-hidden bg-canvas text-ink">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={activePage}
            initial={settings.animationsEnabled ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={settings.animationsEnabled ? { opacity: 0, y: -4 } : undefined}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="flex-1 flex min-w-0 min-h-0 h-full overflow-hidden"
          >
            {activePage === 'chat' && <ChatView />}
            {activePage === 'desktop' && <DesktopView />}
            {activePage === 'models' && <ModelHubView />}
            {activePage === 'tools' && <QuickToolsView />}
            {activePage === 'docs' && <DocsView />}
            {activePage === 'settings' && <SettingsView />}
            {activePage === 'vault' && <VaultView />}
          </motion.div>
        </AnimatePresence>
      </main>

      {appLocked && settings.appPinHash && (
        <LockScreen
          title="LapseAI Locked"
          subtitle="Enter your local PIN or use biometric verification to unlock your offline workspace."
          expectedPinHash={settings.appPinHash}
          biometricEnabled={settings.biometricPromptEnabled}
          onUnlock={() => setAppLocked(false)}
        />
      )}

      <OfflineIndicator />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
