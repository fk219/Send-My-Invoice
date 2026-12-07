import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Lock, Mail, User } from 'lucide-react';
import { sileo } from 'sileo';
import { api, type AuthUser } from '../services/api';

type Mode = 'login' | 'signup' | 'forgot';

export default function AuthScreen({
  onAuthenticated,
  initialMode = 'login',
  initialEmail = '',
  banner,
  headingOverride,
  subcopyOverride,
  onBack,
}: {
  onAuthenticated: (user: AuthUser) => void;
  initialMode?: Mode;
  initialEmail?: string;
  banner?: React.ReactNode;
  headingOverride?: string;
  subcopyOverride?: string;
  onBack?: () => void;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'forgot') {
        const result = await api.forgotPassword({ email });
        const message = result.message || 'If that email has an account, a reset link is on its way.';
        setNotice(message);
        sileo.success({ title: 'Reset link sent', description: message });
        return;
      }
      const result =
        mode === 'signup'
          ? await api.signup({ name, email, password })
          : await api.login({ email, password });
      onAuthenticated(result.user);
      sileo.success({
        title: mode === 'signup' ? 'Workspace created' : 'Welcome back',
        description: mode === 'signup' ? 'Your invoice workspace is ready.' : 'You are signed in.',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not sign in.';
      setError(message);
      sileo.error({ title: 'Could not sign in', description: message });
    } finally {
      setBusy(false);
    }
  }

  const heading =
    mode === 'signup' && headingOverride
      ? headingOverride
      : mode === 'login'
        ? 'Welcome back.'
        : mode === 'signup'
          ? 'Create your workspace.'
          : 'Reset your password.';
  const subcopy =
    mode === 'signup' && subcopyOverride
      ? subcopyOverride
      : mode === 'login'
        ? 'Sign in to your invoices, clients and settings.'
        : mode === 'signup'
          ? 'Your clients and invoices stay private to your account.'
          : 'Enter the email on your account and we will send a one-time link.';

  return (
    <div className="min-h-[100dvh] bg-slate-950 text-white lg:grid lg:grid-cols-[1.04fr_1fr]">
      <aside className="auth-cover relative hidden overflow-hidden bg-[#050b16] lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 -top-40 h-[620px] w-[620px] rounded-full bg-[radial-gradient(circle_at_center,rgba(163,230,53,0.42),rgba(132,204,22,0.12)_45%,transparent_72%)] blur-2xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-52 -left-32 h-[480px] w-[480px] rounded-full bg-[radial-gradient(circle_at_center,rgba(163,230,53,0.14),transparent_68%)] blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.05]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)",
            backgroundSize: "72px 72px",
          }}
        />

        <div className="relative flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-2xl bg-gradient-to-br from-lime-300 via-lime-400 to-lime-500 text-[15px] font-bold text-slate-950 shadow-[0_16px_40px_-16px_rgba(163,230,53,0.8)]">
            C
          </span>
          <span>
            <span className="block text-[15px] font-semibold tracking-[-0.02em]">Clarity</span>
            <span className="mt-1 block text-[10px] uppercase tracking-[0.18em] text-white/50">
              Invoice workspace
            </span>
          </span>
        </div>

        <div className="relative py-16">
          <p className="text-[11px] font-medium uppercase tracking-[0.26em] text-lime-300/80">
            Draft / Send / Get paid
          </p>
          <h2 className="mt-7 font-serif text-[clamp(3.4rem,6vw,5.25rem)] leading-[0.92] tracking-[-0.02em]">
            Invoices that get <span className="text-lime-300">paid.</span>
          </h2>
          <p className="mt-8 max-w-[34ch] text-[14px] leading-6 text-white/55">
            A calm workspace for independent studios. Your clients, your work and the money in one
            place.
          </p>
          <div className="mt-10 flex items-center gap-3 text-[12px] text-white/45">
            <span className="h-px w-10 bg-white/20" />
            <span>clarity-invoice.vercel.app</span>
            <ArrowRight className="size-3.5 text-lime-300/70" aria-hidden="true" />
          </div>
        </div>

        <div className="relative grid grid-cols-3 gap-6 border-t border-white/10 pt-7">
          {[
            ["01", "Clients"],
            ["02", "Invoices"],
            ["03", "Reminders"],
          ].map(([index, label]) => (
            <div key={index}>
              <p className="text-[10px] tabular-nums text-lime-300/60">{index}</p>
              <p className="mt-1 truncate text-[12px] font-medium text-white/70">{label}</p>
            </div>
          ))}
        </div>
      </aside>

      <main className="relative flex min-h-[100dvh] flex-col px-5 py-7 sm:px-10 lg:min-h-0 lg:border-l lg:border-white/10 lg:px-14">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(132,204,22,0.08),transparent_55%)]"
        />

        <div className="relative flex items-center justify-between lg:hidden">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-lime-300 to-lime-500 text-sm font-bold text-slate-950">
              C
            </span>
            <span className="text-[13px] font-semibold tracking-[-0.01em]">Clarity</span>
          </div>
          <a href="/" className="text-[11px] text-slate-500 transition-colors hover:text-slate-300">
            Home
          </a>
        </div>

        <div className="relative flex flex-1 items-center justify-center py-10 sm:py-14">
          <div className="w-full max-w-[404px]">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="mb-7 inline-flex items-center gap-2 text-xs font-medium text-slate-500 transition-colors hover:text-white"
              >
                <ArrowLeft size={14} aria-hidden="true" /> Back to Clarity
              </button>
            ) : null}

            <h1 className="font-serif text-[2rem] leading-[1.02] tracking-[-0.01em] sm:text-[2.375rem]">
              {heading}
            </h1>
            <p className="mt-2 text-[13px] leading-6 text-slate-400">{subcopy}</p>

            {banner ? <div className="mt-5">{banner}</div> : null}

            {error && (
              <div
                role="alert"
                className="mt-5 rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300"
              >
                {error}
              </div>
            )}

            {notice ? (
              <div className="mt-6 space-y-5">
                <div
                  role="status"
                  className="rounded-xl border border-lime-400/25 bg-lime-400/10 px-4 py-3 text-sm text-lime-200"
                >
                  {notice}
                </div>
                <p className="text-xs leading-relaxed text-slate-500">
                  The link expires in 60 minutes and can only be used once. Check your spam folder if
                  it has not arrived in a few minutes.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setNotice(null);
                    setError(null);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-5 py-3 text-sm font-semibold text-slate-200 transition-colors hover:bg-white/5"
                >
                  Back to sign in
                </button>
              </div>
            ) : (
              <form onSubmit={submit} className="mt-7 space-y-4">
                {mode === "signup" && (
                  <label className="block">
                    <span className="text-[11px] uppercase tracking-wider text-slate-500">
                      Your name
                    </span>
                    <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3">
                      <User size={16} className="text-slate-500" />
                      <input
                        required
                        minLength={2}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-slate-600"
                        placeholder="Alex Founder"
                        autoComplete="name"
                      />
                    </div>
                  </label>
                )}

                <label className="block">
                  <span className="text-[11px] uppercase tracking-wider text-slate-500">Email</span>
                  <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3">
                    <Mail size={16} className="text-slate-500" />
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-slate-600"
                      placeholder="you@company.com"
                    />
                  </div>
                </label>

                {mode !== "forgot" && (
                  <label className="block">
                    <span className="flex items-center justify-between gap-3 text-[11px] uppercase tracking-wider text-slate-500">
                      Password
                      {mode === "login" && (
                        <button
                          type="button"
                          onClick={() => {
                            setMode("forgot");
                            setError(null);
                            setNotice(null);
                          }}
                          className="text-xs font-medium normal-case tracking-normal text-slate-400 hover:text-lime-300"
                        >
                          Forgot password?
                        </button>
                      )}
                    </span>
                    <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3">
                      <Lock size={16} className="text-slate-500" />
                      <input
                        required
                        minLength={10}
                        type="password"
                        autoComplete={mode === "login" ? "current-password" : "new-password"}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-slate-600"
                        placeholder={mode === "login" ? "Your password" : "At least 10 characters"}
                      />
                    </div>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-lime-400 px-5 py-3.5 text-sm font-semibold text-slate-950 transition-all hover:bg-lime-300 disabled:opacity-50"
                >
                  {busy
                    ? "Please wait…"
                    : mode === "login"
                      ? "Sign in"
                      : mode === "signup"
                        ? "Create workspace"
                        : "Send reset link"}
                  {!busy && <ArrowRight size={16} />}
                </button>
              </form>
            )}

            {!notice && (
              <div className="mt-6 text-center text-sm text-slate-500">
                {mode === "login" ? (
                  <>
                    New to Clarity?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("signup");
                        setError(null);
                      }}
                      className="font-medium text-lime-400 hover:text-lime-300"
                    >
                      Create an account
                    </button>
                  </>
                ) : mode === "signup" ? (
                  <>
                    Already have an account?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("login");
                        setError(null);
                      }}
                      className="font-medium text-lime-400 hover:text-lime-300"
                    >
                      Sign in
                    </button>
                  </>
                ) : (
                  <>
                    Remembered it?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("login");
                        setError(null);
                      }}
                      className="font-medium text-lime-400 hover:text-lime-300"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <footer className="relative flex items-center justify-between gap-4 text-[11px] text-slate-600">
          <span>Secure cloud workspace</span>
          <span>
            <a href="/terms" className="transition-colors hover:text-slate-300">
              Terms
            </a>
            <span className="mx-2 text-slate-700">/</span>
            <a href="/privacy" className="transition-colors hover:text-slate-300">
              Privacy
            </a>
          </span>
        </footer>
      </main>
    </div>
  );
}
