import React, { useEffect, useMemo, useState } from 'react';
import { Client, Invoice, InvoiceRecurrence, Profile, RecurrenceFrequency } from '../types';
import { formatMoney, summarizeInvoice } from '../services/invoiceMath';
import { effectiveStatus, invoiceEmailHref } from '../services/invoiceDelivery';
import { api, type ReminderHistory } from '../services/api';
import {
  Plus,
  ArrowUpRight,
  DollarSign,
  Clock,
  CheckCircle2,
  FileText,
  Repeat2,
  X,
  MailCheck,
  BellOff,
  History,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

function reminderStatusLabel(status?: string | null) {
  if (!status) return 'sent';
  const key = status.replace(/^email\./, '');
  if (key === 'delivery_delayed') return 'delayed';
  if (key === 'complained') return 'marked spam';
  return key;
}

function reminderOffsetLabel(offset?: number | null) {
  if (offset === null || offset === undefined) return 'Manual';
  if (offset === 0) return 'On the due date';
  return offset < 0 ? `${Math.abs(offset)} days before` : `${offset} days after`;
}

function formatReminderDate(value?: string | null) {
  if (!value) return '';
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function reminderStatusTone(status?: string | null) {
  const key = (status || '').replace(/^email\./, '');
  if (key === 'delivered' || key === 'opened' || key === 'clicked' || key === 'sent') {
    return 'border-lime-400/20 bg-lime-400/5 text-lime-300';
  }
  if (key === 'bounced' || key === 'complained' || key === 'failed') {
    return 'border-red-400/20 bg-red-400/10 text-red-300';
  }
  if (key === 'delivery_delayed') return 'border-amber-400/20 bg-amber-400/10 text-amber-300';
  return 'border-white/10 bg-white/5 text-slate-400';
}

interface DashboardProps {
  invoices: Invoice[];
  clients: Client[];
  profile: Profile;
  onNewInvoice: () => void;
  onEditInvoice: (inv: Invoice) => void;
  onRecurrenceChanged?: () => void | Promise<void>;
  canEdit?: boolean;
}

export default function Dashboard({
  invoices,
  clients,
  profile,
  onNewInvoice,
  onEditInvoice,
  onRecurrenceChanged,
  canEdit = true,
}: DashboardProps) {
  const currency = profile.currency || 'USD';
  const [recurrenceFor, setRecurrenceFor] = useState<Invoice | null>(null);
  const [historyFor, setHistoryFor] = useState<Invoice | null>(null);

  const stats = useMemo(() => {
    let totalRevenue = 0;
    let outstanding = 0;
    let overdue = 0;
    let pendingCount = 0;
    let overdueCount = 0;
    let paidCount = 0;
    let draftCount = 0;

    invoices.forEach(inv => {
      const summary = summarizeInvoice(inv);
      const status = effectiveStatus(inv);

      if (status === 'paid') {
        totalRevenue += summary.total;
        paidCount += 1;
      }
      if (status === 'draft') draftCount += 1;
      if (status === 'sent' || status === 'partial') {
        outstanding += summary.balanceDue;
        pendingCount += 1;
      }
      if (status === 'overdue') {
        outstanding += summary.balanceDue;
        overdue += summary.balanceDue;
        pendingCount += 1;
        overdueCount += 1;
      }
    });

    return {
      totalRevenue,
      outstanding,
      overdue,
      pendingCount,
      overdueCount,
      paidCount,
      draftCount,
    };
  }, [invoices]);

  const chartData = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, index) => {
      const month = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
      const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
      const amount = invoices
        .filter(inv => inv.status === 'paid' && inv.issueDate.startsWith(key))
        .reduce((sum, inv) => sum + summarizeInvoice(inv).total, 0);
      return {
        name: month.toLocaleString('en-US', { month: 'short' }),
        amount,
      };
    });
  }, [invoices]);

  const getClient = (id: string) => clients.find(c => c.id === id);
  const getClientName = (id: string) => getClient(id)?.name ?? 'No client selected';
  const firstName = (profile.name?.trim() || 'there').split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const invoiceLabel = `${invoices.length} invoice${invoices.length === 1 ? '' : 's'}`;

  return (
    <div className="cls-page">
      <header className="cls-page-head">
        <div>
          <h1 className="cls-greeting">{greeting}, {firstName}.</h1>
          <p className="cls-context">
            {invoiceLabel} · {stats.pendingCount} awaiting payment · {stats.overdueCount} overdue
          </p>
        </div>
        <div className="cls-actions">
          <span className="cls-chip">
            <i aria-hidden="true" />
            {canEdit ? 'Live workspace' : 'View only'}
          </span>
          {canEdit ? (
            <button type="button" onClick={onNewInvoice} className="cls-primary">
              <Plus size={16} />
              Create invoice
            </button>
          ) : null}
        </div>
      </header>

      <section className="cls-attention" aria-label="Attention">
        <article className="cls-attention-tile">
          <span className={`cls-attention-icon ${stats.overdue > 0 ? 'is-critical' : ''}`}>
            <ArrowUpRight size={18} />
          </span>
          <div className="cls-attention-copy">
            <p className="cls-attention-value">{formatMoney(stats.overdue, currency)}</p>
            <p className="cls-attention-label">Overdue</p>
            <p className="cls-attention-meta">
              {stats.overdueCount} invoice{stats.overdueCount === 1 ? '' : 's'} past due
            </p>
          </div>
        </article>
        <article className="cls-attention-tile">
          <span className={`cls-attention-icon ${stats.pendingCount > 0 ? 'is-warning' : ''}`}>
            <Clock size={18} />
          </span>
          <div className="cls-attention-copy">
            <p className="cls-attention-value">{stats.pendingCount}</p>
            <p className="cls-attention-label">Awaiting payment</p>
            <p className="cls-attention-meta">Sent and partial invoices</p>
          </div>
        </article>
        <article className="cls-attention-tile">
          <span className="cls-attention-icon">
            <FileText size={18} />
          </span>
          <div className="cls-attention-copy">
            <p className="cls-attention-value">{stats.draftCount}</p>
            <p className="cls-attention-label">Drafts</p>
            <p className="cls-attention-meta">Not sent yet</p>
          </div>
        </article>
        <article className="cls-attention-tile">
          <span className="cls-attention-icon is-good">
            <CheckCircle2 size={18} />
          </span>
          <div className="cls-attention-copy">
            <p className="cls-attention-value">{stats.paidCount}</p>
            <p className="cls-attention-label">Paid invoices</p>
            <p className="cls-attention-meta">Settled in full</p>
          </div>
        </article>
      </section>

      <section className="cls-kpis" aria-label="Key metrics">
        <article className="cls-kpi">
          <p className="cls-kpi-label"><DollarSign size={12} /> Total revenue</p>
          <p className="cls-kpi-value">{formatMoney(stats.totalRevenue, currency)}</p>
          <div className="cls-kpi-foot">
            <span className="cls-delta is-good">Paid</span>
            <span className="cls-kpi-note">Collected to date</span>
          </div>
        </article>
        <article className="cls-kpi">
          <p className="cls-kpi-label"><Clock size={12} /> Outstanding</p>
          <p className="cls-kpi-value">{formatMoney(stats.outstanding, currency)}</p>
          <div className="cls-kpi-foot">
            <span className="cls-delta is-warning">Open</span>
            <span className="cls-kpi-note">Awaiting payment</span>
          </div>
        </article>
        <article className="cls-kpi">
          <p className="cls-kpi-label"><ArrowUpRight size={12} /> Overdue</p>
          <p className="cls-kpi-value">{formatMoney(stats.overdue, currency)}</p>
          <div className="cls-kpi-foot">
            <span className="cls-delta is-critical">Needs chase</span>
            <span className="cls-kpi-note">{stats.overdueCount} past due</span>
          </div>
        </article>
        <article className="cls-kpi">
          <p className="cls-kpi-label"><FileText size={12} /> Invoices</p>
          <p className="cls-kpi-value">{invoices.length}</p>
          <div className="cls-kpi-foot">
            <span className="cls-delta is-calm">All time</span>
            <span className="cls-kpi-note">Every invoice drafted</span>
          </div>
        </article>
        <article className="cls-kpi">
          <p className="cls-kpi-label"><CheckCircle2 size={12} /> Paid</p>
          <p className="cls-kpi-value">{stats.paidCount}</p>
          <div className="cls-kpi-foot">
            <span className="cls-delta is-good">Settled</span>
            <span className="cls-kpi-note">Paid in full</span>
          </div>
        </article>
      </section>

      {/* Chart Section */}
      <div className="cls-card">
        <div className="cls-card-head">
          <div>
            <h2>Revenue history</h2>
            <p>Paid invoices across the last six months.</p>
          </div>
          <span className="cls-chip">6 months</span>
        </div>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--cls-line-soft)" />
              <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--cls-muted)', fontSize: 12 }} dy={10} />
              <YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--cls-muted)', fontSize: 12 }} dx={-10} />
              <Tooltip
                cursor={{ fill: 'var(--cls-line-soft)' }}
                contentStyle={{
                  backgroundColor: 'var(--cls-card)',
                  borderRadius: '12px',
                  border: '1px solid var(--cls-line)',
                  boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.5)',
                  color: 'var(--cls-ink)'
                }}
                itemStyle={{ color: 'var(--cls-accent)' }}
              />
              <Bar dataKey="amount" fill="var(--cls-accent-2)" radius={[4, 4, 0, 0]} barSize={40} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent Invoices List */}
      <div className="cls-card">
        <div className="cls-card-head">
          <div>
            <h2>Invoices</h2>
            <p>Every invoice, its status and the next action.</p>
          </div>
          <span className="cls-chip">{invoices.length} total</span>
        </div>
        <div className="cls-table-wrap">
          <table className="cls-table">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Client</th>
                <th>Date</th>
                <th>Amount</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => {
                const total = summarizeInvoice(inv).total;
                const status = effectiveStatus(inv);
                const client = getClient(inv.clientId);
                const canRemind = status === 'sent' || status === 'partial' || status === 'overdue';

                return (
                  <tr key={inv.id} className="hover:bg-white/[0.02] transition-colors group">
                    <td className="px-6 py-4">
                      <div className="font-mono text-lime-400">{inv.number}</div>
                      {inv.recurrence?.active ? (
                        <div className="mt-1 flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500">
                          <Repeat2 size={10} aria-hidden="true" />
                          {inv.recurrence.frequency} · next {inv.recurrence.nextRunDate}
                        </div>
                      ) : null}
                      {inv.reminderCount ? (
                        <button
                          type="button"
                          onClick={() => setHistoryFor(inv)}
                          className="mt-1 flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500 transition-colors hover:text-lime-300"
                          aria-label="View reminder history"
                          title="View reminder history"
                        >
                          <MailCheck size={10} aria-hidden="true" />
                          {inv.reminderCount} reminder{inv.reminderCount === 1 ? '' : 's'} ·{' '}
                          {reminderStatusLabel(inv.reminderStatus)}
                        </button>
                      ) : null}
                      {inv.autoRemind === false ? (
                        <div className="mt-1 flex items-center gap-1 text-[9px] uppercase tracking-wider text-amber-400/80">
                          <BellOff size={10} aria-hidden="true" />
                          auto reminders paused
                        </div>
                      ) : null}
                    </td>
                    <td className="px-6 py-4 text-slate-300 font-medium">{getClientName(inv.clientId)}</td>
                    <td className="px-6 py-4 text-slate-500">{inv.issueDate}</td>
                    <td className="px-6 py-4 font-medium text-white">{formatMoney(total, inv.currency || currency)}</td>
                    <td className="px-6 py-4">
                      <span className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${status === 'paid' ? 'bg-lime-400/10 text-lime-400 border-lime-400/20' :
                        status === 'sent' ? 'bg-blue-400/10 text-blue-400 border-blue-400/20' :
                          status === 'overdue' ? 'bg-red-400/10 text-red-400 border-red-400/20' :
                            'bg-slate-400/10 text-slate-400 border-slate-400/20'
                        }`}>
                        {status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2 text-xs">
                        {canEdit ? <ShareInvoiceButton invoice={inv} /> : null}
                        <a
                          href={invoiceEmailHref(inv, client, profile)}
                          className="text-slate-500 hover:text-lime-300 transition-colors"
                          title="Open an email draft in your mail app"
                        >
                          Email
                        </a>
                        {canEdit && canRemind && (
                          <SendReminderButton invoice={inv} onSent={onRecurrenceChanged} />
                        )}
                        {canEdit && profile.autoReminders ? (
                          <AutoRemindButton invoice={inv} onChanged={onRecurrenceChanged} />
                        ) : null}
                        {canEdit && (
                          <>
                            <button
                              onClick={() => setRecurrenceFor(inv)}
                              className="text-slate-500 hover:text-lime-300 transition-colors"
                              title="Set up a recurring schedule for this invoice"
                            >
                              Repeat
                            </button>
                            <button
                              onClick={() => onEditInvoice(inv)}
                              className="text-slate-500 hover:text-white transition-colors p-2 hover:bg-white/5 rounded-lg opacity-0 group-hover:opacity-100"
                            >
                              Edit
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {invoices.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-slate-500">
                    No invoices yet. Create your first invoice to start tracking revenue.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {recurrenceFor ? (
        <RecurrenceDialog
          invoice={recurrenceFor}
          onClose={() => setRecurrenceFor(null)}
          onSaved={onRecurrenceChanged}
        />
      ) : null}

      {historyFor ? (
        <ReminderHistoryDialog
          invoice={historyFor}
          onClose={() => setHistoryFor(null)}
          onChanged={onRecurrenceChanged}
        />
      ) : null}
    </div>
  );
}

function RecurrenceDialog({
  invoice,
  onClose,
  onSaved,
}: {
  invoice: Invoice;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
}) {
  const existing = invoice.recurrence ?? null;
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(existing?.frequency ?? 'monthly');
  const [startDate, setStartDate] = useState(
    existing?.nextRunDate ?? new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveRecurrence(invoice.id, { frequency, startDate });
      await onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the schedule.');
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteRecurrence(invoice.id);
      await onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not stop the schedule.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recurrence-title"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">Repeat invoice</p>
            <h3 id="recurrence-title" className="mt-1 font-display text-xl font-semibold tracking-wide text-white">
              {invoice.number}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            aria-label="Close"
            autoFocus
          >
            <X size={18} />
          </button>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-400">
          Clarity creates a draft invoice on this schedule. You review and send each one. The first
          draft appears on the date below.
        </p>

        <div className="mt-5">
          <span className="text-[10px] uppercase tracking-wider text-slate-500">Frequency</span>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {(['weekly', 'monthly', 'quarterly'] as RecurrenceFrequency[]).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setFrequency(option)}
                className={`rounded-xl border px-3 py-2.5 text-xs font-medium capitalize transition-colors ${
                  frequency === option
                    ? 'border-lime-400/40 bg-lime-400/10 text-lime-300'
                    : 'border-white/10 bg-white/[0.02] text-slate-400 hover:border-white/20 hover:text-white'
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>

        <label className="mt-5 block">
          <span className="text-[10px] uppercase tracking-wider text-slate-500">First invoice date</span>
          <input
            type="date"
            value={startDate}
            min={new Date().toISOString().slice(0, 10)}
            onChange={(event) => setStartDate(event.target.value)}
            className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-white outline-none focus:border-lime-400/50"
          />
        </label>

        {existing ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5 text-[11px] text-slate-400">
            <Repeat2 size={13} className="text-lime-400" aria-hidden="true" />
            Currently {existing.frequency} · next {existing.nextRunDate}
          </div>
        ) : null}

        {error ? (
          <div role="alert" className="mt-4 rounded-xl border border-red-400/20 bg-red-400/10 px-3 py-2.5 text-xs text-red-300">
            {error}
          </div>
        ) : null}

        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy}
            className="flex-1 rounded-xl bg-lime-400 px-4 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-lime-300 disabled:opacity-50"
          >
            {busy ? 'Saving…' : existing ? 'Update schedule' : 'Start repeating'}
          </button>
          {existing ? (
            <button
              type="button"
              onClick={() => void stop()}
              disabled={busy}
              className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm font-medium text-red-200 transition-colors hover:bg-red-400/20 disabled:opacity-50"
            >
              Stop
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ShareInvoiceButton({ invoice }: { invoice: Invoice }) {
  const [status, setStatus] = useState<'idle' | 'working' | 'copied' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function share() {
    if (status === 'working') return;
    setStatus('working');
    setMessage('Creating a public link…');
    try {
      const { url } = await api.shareInvoice(invoice.id);
      try {
        await navigator.clipboard.writeText(url);
        setMessage('Link copied to your clipboard.');
      } catch {
        window.prompt('Copy this invoice link', url);
        setMessage('Link ready. Copy it from the prompt.');
      }
      setStatus('copied');
      window.setTimeout(() => {
        setStatus('idle');
        setMessage('');
      }, 3200);
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Could not create the link.');
      window.setTimeout(() => {
        setStatus('idle');
        setMessage('');
      }, 4200);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      title={message || 'Create a public, read-only invoice link'}
      className={`transition-colors ${
        status === 'copied'
          ? 'text-lime-300'
          : status === 'error'
            ? 'text-red-300'
            : 'text-slate-500 hover:text-lime-300'
      }`}
    >
      {status === 'working'
        ? 'Sharing…'
        : status === 'copied'
          ? 'Copied'
          : status === 'error'
            ? 'Retry'
            : 'Share'}
    </button>
  );
}

function SendReminderButton({
  invoice,
  onSent,
}: {
  invoice: Invoice;
  onSent?: () => void | Promise<void>;
}) {
  const [status, setStatus] = useState<'idle' | 'working' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const lastSent = invoice.lastRemindedAt
    ? new Date(invoice.lastRemindedAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      })
    : null;
  const delivery = invoice.reminderStatus ? reminderStatusLabel(invoice.reminderStatus) : null;

  async function remind() {
    if (status === 'working') return;
    setStatus('working');
    setMessage('Sending the reminder…');
    try {
      const result = await api.remindInvoice(invoice.id);
      setStatus('sent');
      setMessage(`Reminder sent to ${result.sentTo}.`);
      void onSent?.();
      window.setTimeout(() => {
        void (async () => {
          try {
            await api.refreshReminderStatus(invoice.id);
            await onSent?.();
          } catch {
            // The hourly status poll will catch up if the provider is slow.
          }
        })();
      }, 3500);
      window.setTimeout(() => {
        setStatus('idle');
        setMessage('');
      }, 5000);
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Could not send the reminder.');
      window.setTimeout(() => {
        setStatus('idle');
        setMessage('');
      }, 5000);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void remind()}
      title={
        message ||
        (lastSent
          ? `Last reminder sent ${lastSent}${delivery ? ` · ${delivery}` : ''}. Send another email now.`
          : 'Send a payment reminder from Clarity')
      }
      className={`transition-colors ${
        status === 'sent'
          ? 'text-lime-300'
          : status === 'error'
            ? 'text-red-300'
            : 'text-amber-400/80 hover:text-amber-300'
      }`}
    >
      {status === 'working'
        ? 'Sending…'
        : status === 'sent'
          ? 'Sent'
          : status === 'error'
            ? 'Retry'
            : lastSent
              ? `Remind · ${lastSent}`
              : 'Remind'}
    </button>
  );
}

function AutoRemindButton({
  invoice,
  onChanged,
}: {
  invoice: Invoice;
  onChanged?: () => void | Promise<void>;
}) {
  const paused = invoice.autoRemind === false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.setInvoiceAutoRemind(invoice.id, paused);
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update automatic reminders.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      title={
        error ||
        (paused
          ? 'Resume automatic reminders for this invoice'
          : 'Pause automatic reminders for this invoice')
      }
      className={`transition-colors disabled:opacity-50 ${
        paused ? 'text-amber-300/90 hover:text-amber-200' : 'text-slate-500 hover:text-lime-300'
      }`}
    >
      {busy ? 'Saving…' : error ? 'Retry' : paused ? 'Resume auto' : 'Pause auto'}
    </button>
  );
}

function ReminderHistoryDialog({
  invoice,
  onClose,
  onChanged,
}: {
  invoice: Invoice;
  onClose: () => void;
  onChanged?: () => void | Promise<void>;
}) {
  const [history, setHistory] = useState<ReminderHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setHistory(await api.getReminderHistory(invoice.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load reminder history.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [invoice.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    setError(null);
    try {
      await api.refreshReminderStatus(invoice.id);
      await load();
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh the delivery status.');
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reminder-history-title"
      onMouseDown={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/5 p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-lime-400/20 bg-lime-400/10 text-lime-300">
              <History size={17} />
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">
                Reminder history
              </p>
              <h3
                id="reminder-history-title"
                className="mt-1 font-display text-lg font-semibold tracking-wide text-white"
              >
                {invoice.number}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            aria-label="Close"
            autoFocus
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-white/5 px-6 py-3">
          <p className="text-[11px] text-slate-500">
            Status updates automatically from Resend.
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-300 transition-colors hover:bg-white/5 disabled:opacity-50"
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {error ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/10 px-3 py-2.5 text-xs text-red-300"
            >
              <span className="flex-1">{error}</span>
              <button type="button" onClick={() => void load()} className="underline">
                Retry
              </button>
            </div>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-400">
              <Loader2 size={15} className="animate-spin" /> Loading reminders…
            </div>
          ) : history && history.reminders.length ? (
            <ul className="space-y-3">
              {history.reminders.map((reminder) => {
                const status = reminder.lastEvent || reminder.status;
                return (
                  <li
                    key={reminder.id}
                    className="rounded-xl border border-white/10 bg-white/[0.02] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-white">
                          {reminder.kind === 'auto'
                            ? `Automatic · ${reminderOffsetLabel(reminder.offsetDays)}`
                            : 'Manual reminder'}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {formatReminderDate(reminder.sentAt)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider ${reminderStatusTone(status)}`}
                      >
                        {reminderStatusLabel(status)}
                      </span>
                    </div>

                    {reminder.events.length ? (
                      <ol className="mt-3 space-y-1.5 border-l border-white/10 pl-3">
                        {reminder.events.map((event) => (
                          <li key={event.id} className="flex items-center justify-between gap-3">
                            <span className="text-[11px] capitalize text-slate-300">
                              {reminderStatusLabel(event.type)}
                            </span>
                            <time className="text-[10px] text-slate-600">
                              {formatReminderDate(event.createdAt)}
                            </time>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="mt-3 text-[11px] text-slate-500">
                        Waiting for the next Resend event.
                      </p>
                    )}

                    {reminder.resendId ? (
                      <p className="mt-3 truncate font-mono text-[9px] text-slate-600">
                        Resend {reminder.resendId}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="rounded-xl border border-dashed border-white/10 px-5 py-8 text-center">
              <MailCheck size={20} className="mx-auto text-slate-600" />
              <p className="mt-3 text-sm text-slate-400">No reminders sent for this invoice yet.</p>
              <p className="mt-1 text-xs text-slate-500">
                Manual and automatic reminders will appear here with their delivery events.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
