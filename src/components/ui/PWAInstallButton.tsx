import React, { useState } from 'react';
import { Download, Share2, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Modal } from './Modal';
import { Button } from './Primitives';

interface PWAInstallButtonProps {
  compact?: boolean;
  showWhenUnsupported?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  showWhenUnsupported = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <Button
        variant="primary"
        size="sm"
        onClick={() => {
          void install();
        }}
        aria-label="Install LapseAI as offline app"
        title="Install LapseAI for offline use"
      >
        <Download className="w-3.5 h-3.5" />
        <span className={compact ? 'hidden sm:inline' : ''}>Install App</span>
      </Button>
    );
  }

  if (isIOS || showWhenUnsupported) {
    return (
      <>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setShowGuide(true)}
          aria-label="How to install LapseAI"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span className={compact ? 'hidden sm:inline' : ''}>
            {isIOS ? 'Install on iOS' : 'Install Guide'}
          </span>
        </Button>

        <Modal
          open={showGuide}
          onClose={() => setShowGuide(false)}
          title={isIOS ? 'Install LapseAI on iPhone / iPad' : 'Install LapseAI as an Offline App'}
          maxWidth="sm"
          footer={
            <Button variant="primary" size="sm" onClick={() => setShowGuide(false)}>
              Got it
            </Button>
          }
        >
          {isIOS ? (
            <div className="space-y-2.5 text-sm text-ink-secondary leading-relaxed">
              <p className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-accent shrink-0" />
                <span>
                  1. Tap the <strong className="text-ink">Share</strong> button in Safari&apos;s toolbar.
                </span>
              </p>
              <p>
                2. Scroll down and tap <strong className="text-ink">Add to Home Screen</strong>.
              </p>
              <p className="text-xs text-ink-muted">
                Once added, LapseAI launches fullscreen and works offline using cached assets and IndexedDB.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 text-sm text-ink-secondary leading-relaxed">
              <p>
                Open your deployed HTTPS site (such as <strong className="text-ink">github.io</strong>) in Chrome, Edge, or Brave.
              </p>
              <p>
                Tap the browser menu (or address bar install icon) and select{' '}
                <strong className="text-ink">Install LapseAI</strong> / <strong className="text-ink">Add to Home Screen</strong>.
              </p>
              <p className="text-xs text-ink-muted">
                After the first load, the service worker caches the workspace so you can open and use it offline anytime.
              </p>
            </div>
          )}
        </Modal>
      </>
    );
  }

  return null;
};
