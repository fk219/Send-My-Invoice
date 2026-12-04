import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Lock } from 'lucide-react';
import { api } from '../services/api';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6 relative overflow-hidden">
      <div className="fixed inset-0 bg-[radial-gradient(circle_at_top_right,_var(--tw-gradient-stops))] from-lime-900/20 via-slate-950/0 to-slate-950/0 pointer-events-none" />
      <div className="fixed inset-0 bg-[radial-gradient(circle_at_bottom_left,_var(--tw-gradient-stops))] from-blue-900/10 via-slate-950/0 to-slate-950/0 pointer-events-none" />
      <div className="relative z-10 w-full max-w-md">
        <div className="flex items-center gap-3 mb-8">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-lime-400 to-lime-600 flex items-center justify-center text-slate-950 font-bold shadow-[0_0_20px_rgba(132,204,22,0.4)]">
            C
          </div>
          <div>
            <p className="font-display text-2xl font-semibold tracking-wide">Clarity</p>
            <p className="text-xs text-slate-500">Invoices that get paid.</p>
          </div>
        </div>
        <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-8 backdrop-blur-xl shadow-2xl">
          {children}
        </div>
      </div>
    </div>
  );
}

export function ResetPasswordScreen({
  token,
  onDone,
}: {
  token: string;
  onDone: () => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError('Use at least 10 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.resetPassword({ token, password });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <Shell>
        <h1 className="text-2xl font-display font-semibold tracking-wide">This link is incomplete.</h1>
        <p className="text-sm text-slate-400 mt-3 leading-relaxed">
          The reset token is missing. Request a fresh link from the sign-in screen; each link can only be
          used once.
        </p>
        <button
          type="button"
          onClick={onDone}
          className="mt-6 w-full flex items-center justify-center gap-2 rounded-xl bg-lime-400 px-5 py-3.5 text-sm font-semibold text-slate-950 transition-all hover:bg-lime-300"
        >
          Back to sign in <ArrowRight size={16} />
        </button>
      </Shell>
    );
  }

  if (done) {
    return (
      <Shell>
        <div className="w-11 h-11 rounded-full bg-lime-400/15 border border-lime-400/30 flex items-center justify-center text-lime-300">
          <Check size={20} />
        </div>
        <h1 className="mt-5 text-2xl font-display font-semibold tracking-wide">Password changed.</h1>
        <p className="text-sm text-slate-400 mt-3 leading-relaxed">
          Every signed-in device has been signed out. Sign in with the new password to reopen your workspace.
        </p>
        <button
          type="button"
          onClick={onDone}
          className="mt-6 w-full flex items-center justify-center gap-2 rounded-xl bg-lime-400 px-5 py-3.5 text-sm font-semibold text-slate-950 transition-all hover:bg-lime-300"
        >
          Sign in <ArrowRight size={16} />
        </button>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="text-2xl font-display font-semibold tracking-wide">Choose a new password.</h1>
      <p className="text-sm text-slate-400 mt-2">
        Use at least 10 characters. This link expires 60 minutes after it was sent.
      </p>

      {error && (
        <div role="alert" className="mt-5 rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <form onSubmit={submit} className="mt-6 space-y-4">
        <label className="block">
          <span className="text-[11px] uppercase tracking-wider text-slate-500">New password</span>
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3">
            <Lock size={16} className="text-slate-500" />
            <input
              required
              minLength={10}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-slate-600"
              placeholder="At least 10 characters"
            />
          </div>
        </label>

        <label className="block">
          <span className="text-[11px] uppercase tracking-wider text-slate-500">Confirm password</span>
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3">
            <Lock size={16} className="text-slate-500" />
            <input
              required
              minLength={10}
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-slate-600"
              placeholder="Type it again"
            />
          </div>
        </label>

        <button
          type="submit"
          disabled={busy}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-lime-400 px-5 py-3.5 text-sm font-semibold text-slate-950 transition-all hover:bg-lime-300 disabled:opacity-50"
        >
          {busy ? 'Changing…' : 'Change password'}
          {!busy && <ArrowRight size={16} />}
        </button>
      </form>

      <button
        type="button"
        onClick={onDone}
        className="mt-5 w-full text-center text-xs text-slate-500 transition-colors hover:text-slate-300"
      >
        Cancel and return to sign in
      </button>
    </Shell>
  );
}

export function VerifyEmailScreen({
  token,
  onDone,
}: {
  token: string;
  onDone: () => void;
}) {
  const [state, setState] = useState<'working' | 'done' | 'error'>(token ? 'working' : 'error');
  const [message, setMessage] = useState(
    token ? 'Confirming your address…' : 'This link is missing its token.',
  );
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    let alive = true;
    api
      .verifyEmail({ token })
      .then(() => {
        if (!alive) return;
        setState('done');
        setMessage('Your email address is confirmed.');
      })
      .catch((err) => {
        if (!alive) return;
        setState('error');
        setMessage(err instanceof Error ? err.message : 'This link is invalid or has expired.');
      });
    return () => {
      alive = false;
    };
  }, [token]);

  return (
    <Shell>
      {state === 'working' ? (
        <>
          <div className="w-6 h-6 border-2 border-lime-400 border-t-transparent rounded-full animate-spin" />
          <h1 className="mt-5 text-2xl font-display font-semibold tracking-wide">Confirming your email.</h1>
          <p className="text-sm text-slate-400 mt-3">{message}</p>
        </>
      ) : state === 'done' ? (
        <>
          <div className="w-11 h-11 rounded-full bg-lime-400/15 border border-lime-400/30 flex items-center justify-center text-lime-300">
            <Check size={20} />
          </div>
          <h1 className="mt-5 text-2xl font-display font-semibold tracking-wide">Email confirmed.</h1>
          <p className="text-sm text-slate-400 mt-3 leading-relaxed">
            Password reset and invoice delivery will reach this address. Nothing else changes.
          </p>
          <button
            type="button"
            onClick={onDone}
            className="mt-6 w-full flex items-center justify-center gap-2 rounded-xl bg-lime-400 px-5 py-3.5 text-sm font-semibold text-slate-950 transition-all hover:bg-lime-300"
          >
            Continue to Clarity <ArrowRight size={16} />
          </button>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-display font-semibold tracking-wide">That link did not work.</h1>
          <p className="text-sm text-slate-400 mt-3 leading-relaxed">
            {message} Confirmation links expire after 24 hours. Sign in and request a new one from the
            verification banner.
          </p>
          <button
            type="button"
            onClick={onDone}
            className="mt-6 w-full flex items-center justify-center gap-2 rounded-xl bg-lime-400 px-5 py-3.5 text-sm font-semibold text-slate-950 transition-all hover:bg-lime-300"
          >
            Back to Clarity <ArrowRight size={16} />
          </button>
        </>
      )}
    </Shell>
  );
}
