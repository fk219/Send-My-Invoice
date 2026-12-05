import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Loader2, Printer } from 'lucide-react';
import InvoicePreview from './InvoicePreview';
import { api, type PublicInvoice } from '../services/api';
import type { Client, Profile } from '../types';

const FALLBACK_PROFILE: Profile = {
  id: '',
  name: '',
  email: '',
  address: '',
  logoUrl: '',
  brandColor: '#4f46e5',
  currency: 'USD',
  invoiceFormat: 'INV-{YYYY}-{NNNN}',
  fontFamily: 'sans',
  website: '',
};

const EMPTY_CLIENT: Client = { id: '', name: '', email: '', address: '' };

const STATUS_STYLE: Record<string, string> = {
  paid: 'bg-lime-400/15 text-lime-700 border-lime-500/30',
  sent: 'bg-blue-500/10 text-blue-700 border-blue-500/25',
  overdue: 'bg-red-500/10 text-red-700 border-red-500/25',
  partial: 'bg-amber-500/10 text-amber-700 border-amber-500/25',
  draft: 'bg-slate-500/10 text-slate-600 border-slate-500/20',
};

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="public-invoice-page">{children}</div>;
}

export default function PublicInvoicePage({
  token,
  onClose,
}: {
  token: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<PublicInvoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .getPublicInvoice(token)
      .then((result) => {
        if (alive) setData(result);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : 'Invoice not found.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    if (!data) return;
    const previous = document.title;
    document.title = `${data.invoice.number} — Clarity`;
    return () => {
      document.title = previous;
    };
  }, [data]);

  if (loading) {
    return (
      <Frame>
        <div className="public-invoice-state">
          <Loader2 className="size-6 animate-spin text-slate-400" aria-hidden="true" />
          <h1>Opening invoice…</h1>
          <p>The secure link is being checked.</p>
        </div>
      </Frame>
    );
  }

  if (error || !data) {
    return (
      <Frame>
        <div className="public-invoice-state">
          <span className="public-invoice-state-mark" aria-hidden="true">
            !
          </span>
          <h1>This invoice is unavailable.</h1>
          <p>{error || 'The link is invalid or has been revoked by the sender.'}</p>
          <button type="button" onClick={onClose} className="public-invoice-button">
            <ArrowLeft size={15} aria-hidden="true" /> Back to Clarity
          </button>
        </div>
      </Frame>
    );
  }

  const profile = data.profile ?? FALLBACK_PROFILE;
  const client = data.client ?? EMPTY_CLIENT;
  const status = data.invoice.status || 'draft';

  return (
    <Frame>
      <header className="public-invoice-bar">
        <div className="public-invoice-bar-inner">
          <button type="button" onClick={onClose} className="public-invoice-brand" aria-label="Back to Clarity">
            <span aria-hidden="true">C</span>
            <strong>Clarity</strong>
          </button>
          <div className="public-invoice-actions">
            <span className={`public-invoice-status ${STATUS_STYLE[status] || STATUS_STYLE.draft}`}>
              {status === 'paid' ? (
                <Check size={11} aria-hidden="true" />
              ) : (
                <i className="public-invoice-status-dot" aria-hidden="true" />
              )}
              {status}
            </span>
            <button type="button" onClick={() => window.print()} className="public-invoice-button">
              <Printer size={15} aria-hidden="true" /> Print / Save PDF
            </button>
          </div>
        </div>
      </header>

      <main className="public-invoice-main">
        <p className="public-invoice-meta">
          Invoice {data.invoice.number} · shared by {profile.name || 'the sender'}
        </p>
        <div className="public-invoice-paper" id="invoice-preview-container">
          <InvoicePreview invoice={data.invoice} client={client} profile={profile} />
        </div>
      </main>

      <footer className="public-invoice-foot">
        <span>Read-only invoice · this link can be revoked by the sender.</span>
        <button type="button" onClick={onClose}>
          Sent with <strong>Clarity</strong>
        </button>
      </footer>
    </Frame>
  );
}
