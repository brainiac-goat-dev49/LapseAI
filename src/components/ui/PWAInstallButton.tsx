import React, { useState } from 'react';
import { CheckCircle2, Download, Share2 } from 'lucide-react';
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
  const { isInstallable, isInstalled, isIOS, swReady, inIframe, install } = usePWAInstall();
  const [showStatusModal, setShowStatusModal] = useState(false);

  // Already running as an installed standalone PWA
  if (isInstalled) {
    if (!showWhenUnsupported) return null;
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-500">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Installed as App</span>
      </span>
    );
  }

  // Native Chromium / Android / Desktop PWA install dialog ready
  if (isInstallable) {
    return (
      <Button
        variant="primary"
        size="sm"
        onClick={() => {
          void install();
        }}
        aria-label="Install LapseAI app"
        title="Install LapseAI as a standalone offline app"
      >
        <Download className="w-3.5 h-3.5" />
        <span className={compact ? 'hidden sm:inline' : ''}>Install App</span>
      </Button>
    );
  }

  // In Settings, still show a clear Install App button that triggers native info
  if (showWhenUnsupported || isIOS) {
    return (
      <>
        <Button
          variant="primary"
          size="sm"
          onClick={async () => {
            const outcome = await install();
            if (outcome === 'unavailable') {
              setShowStatusModal(true);
            }
          }}
          aria-label="Install LapseAI app"
        >
          <Download className="w-3.5 h-3.5" />
          <span className={compact ? 'hidden sm:inline' : ''}>Install App</span>
        </Button>

        <Modal
          open={showStatusModal}
          onClose={() => setShowStatusModal(false)}
          title={isIOS ? 'Install LapseAI on Safari (iOS)' : 'Native PWA Install Not Ready Yet'}
          maxWidth="sm"
          footer={
            <Button variant="primary" size="sm" onClick={() => setShowStatusModal(false)}>
              Got it
            </Button>
          }
        >
          {isIOS ? (
            <div className="space-y-2.5 text-sm text-ink-secondary leading-relaxed">
              <p className="flex items-start gap-2">
                <Share2 className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                <span>
                  Safari on iOS does not support the automatic install prompt yet. Open the{' '}
                  <strong className="text-ink">Share</strong> menu and select{' '}
                  <strong className="text-ink">Add to Home Screen</strong> to run LapseAI as a standalone app.
                </span>
              </p>
            </div>
          ) : inIframe ? (
            <div className="space-y-2.5 text-sm text-ink-secondary leading-relaxed">
              <p>
                Browsers block native PWA install prompts inside embedded previews. Open your deployed HTTPS link directly in{' '}
                <strong className="text-ink">Chrome, Edge, or Brave</strong>, then tap{' '}
                <strong className="text-ink">Install App</strong> to install it directly on your device.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 text-sm text-ink-secondary leading-relaxed">
              <p>
                {swReady
                  ? 'The offline service worker is active, so Chrome/Edge may either show the Install icon in the address bar / browser menu (Install app) or wait until the prompt becomes eligible.'
                  : 'Waiting for the offline service worker to finish activating. Reload once over HTTPS, then click Install App to trigger the native browser install dialog.'}
              </p>
              <p className="text-xs text-ink-muted">
                Tip: If you already dismissed the prompt or previously installed LapseAI, check your browser menu for{' '}
                <strong className="text-ink">Install app</strong> or <strong className="text-ink">Open in LapseAI</strong>.
              </p>
            </div>
          )}
        </Modal>
      </>
    );
  }

  return null;
};
