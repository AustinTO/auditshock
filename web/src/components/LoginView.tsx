import React, { useState } from 'react';
import { apiClient } from '../lib/api';

interface Props {
  onAuthenticated: () => void;
}

export function LoginView({ onAuthenticated }: Props) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await apiClient.requestOtp(email.trim());
      setCodeSent(true);
      setNotice('A 6-digit single-use login code has been sent to your email.');
    } catch (err: any) {
      setError(err?.message || 'Unable to send login code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiClient.verifyOtp(email.trim(), code.trim());
      onAuthenticated();
    } catch (err: any) {
      setError(err?.message || 'Invalid or expired code.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: 460, paddingTop: 72 }}>
      <div className="card">
        <div className="brand" style={{ marginBottom: 12 }}>
          <span className="brand-mark">A</span>
          <span>AuditShock 2.0</span>
        </div>
        <h1 style={{ margin: '0 0 8px', fontSize: 24 }}>Workers&apos; Comp Audit Rescue</h1>
        <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>
          Reconstruct unexpected carrier audit bills, inspect subcontractor COIs side-by-side, and export a
          defensible evidence packet for your broker.
        </p>

        {error && <div className="banner banner-error">{error}</div>}
        {notice && <div className="banner banner-warn">{notice}</div>}

        {!codeSent ? (
          <form onSubmit={handleRequestOtp} className="grid">
            <div>
              <label className="label" htmlFor="login-email">
                Work Email
              </label>
              <input
                id="login-email"
                type="email"
                className="input"
                required
                autoComplete="email"
                placeholder="owner@contractor.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Sending code...' : 'Send 6-Digit Login Code'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="grid">
            <div>
              <label className="label" htmlFor="login-code">
                6-Digit Login Code
              </label>
              <input
                id="login-code"
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                className="input mono"
                required
                autoComplete="one-time-code"
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={busy}
                style={{ fontSize: 22, letterSpacing: '0.28em', textAlign: 'center' }}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Verifying...' : 'Verify & Open Workspace'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                setCodeSent(false);
                setCode('');
                setNotice(null);
              }}
            >
              Use a different email
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
