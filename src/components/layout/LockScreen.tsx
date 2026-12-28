import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Fingerprint, Lock } from 'lucide-react';
import { verifyLocalPin } from '../../utils/workspaceLogic';
import { Button } from '../ui/Primitives';

interface LockScreenProps {
  title: string;
  subtitle: string;
  expectedPinHash: string;
  biometricEnabled?: boolean;
  inline?: boolean;
  onUnlock: () => void;
}

export const LockScreen: React.FC<LockScreenProps> = ({
  title,
  subtitle,
  expectedPinHash,
  biometricEnabled = true,
  inline = false,
  onUnlock,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checkingBio, setCheckingBio] = useState(false);

  const attemptUnlock = (candidate: string) => {
    if (verifyLocalPin(candidate, expectedPinHash)) {
      setError('');
      setPin('');
      onUnlock();
    } else {
      setError('Incorrect PIN. Demo default for locked threads is 1234.');
      setPin('');
    }
  };

  const handleDigit = (digit: string) => {
    if (pin.length >= 6) return;
    const next = pin + digit;
    setPin(next);
    setError('');
    if (next.length >= 4 && verifyLocalPin(next, expectedPinHash)) {
      window.setTimeout(onUnlock, 120);
    }
  };

  const handleBiometric = () => {
    setCheckingBio(true);
    setError('');
    window.setTimeout(() => {
      setCheckingBio(false);
      onUnlock();
    }, 520);
  };

  const wrapperClass = inline
    ? 'flex-1 flex items-center justify-center p-6 bg-canvas'
    : 'fixed inset-0 z-[70] flex items-center justify-center p-6 bg-canvas';

  return (
    <div className={wrapperClass}>
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-xs rounded-2xl border border-line-strong bg-surface p-6 shadow-2xl text-center"
      >
        <div className="w-11 h-11 rounded-xl bg-accent-soft text-accent mx-auto flex items-center justify-center mb-4">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
        <p className="text-xs text-ink-muted mt-1 leading-relaxed">{subtitle}</p>

        {/* PIN input indicator */}
        <div className="flex items-center justify-center gap-2.5 my-5" aria-label="PIN progress">
          {[0, 1, 2, 3].map((idx) => (
            <span
              key={idx}
              className={`w-3 h-3 rounded-full border transition-colors ${
                pin.length > idx
                  ? 'bg-accent border-accent'
                  : 'bg-canvas border-line-strong'
              }`}
            />
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            attemptUnlock(pin);
          }}
          className="space-y-3"
        >
          <input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              setError('');
            }}
            placeholder="Enter local PIN"
            aria-label="Enter local PIN"
            className="w-full h-9 px-3 rounded-lg border border-line bg-canvas text-center font-mono text-sm tracking-widest text-ink focus:outline-none focus:border-accent"
          />

          <div className="grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => handleDigit(d)}
                className="h-10 rounded-lg border border-line bg-canvas hover:bg-elevated text-sm font-mono font-medium text-ink transition-colors cursor-pointer"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPin((p) => p.slice(0, -1))}
              className="h-10 rounded-lg border border-line bg-canvas hover:bg-elevated text-xs text-ink-secondary cursor-pointer"
            >
              Del
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="h-10 rounded-lg border border-line bg-canvas hover:bg-elevated text-sm font-mono font-medium text-ink cursor-pointer"
            >
              0
            </button>
            <Button type="submit" variant="primary" className="h-10 px-0 text-xs">
              Unlock
            </Button>
          </div>
        </form>

        {error && <p className="text-xs text-rose-500 mt-3">{error}</p>}

        {biometricEnabled && (
          <button
            type="button"
            onClick={handleBiometric}
            disabled={checkingBio}
            className="mt-4 w-full h-9 rounded-lg border border-line hover:border-line-strong text-xs font-medium text-ink-secondary hover:text-ink inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Fingerprint className="w-4 h-4 text-accent" />
            {checkingBio ? 'Verifying device key...' : 'Use Device Biometric'}
          </button>
        )}
      </motion.div>
    </div>
  );
};
