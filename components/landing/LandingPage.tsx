import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import InvoiceSpecimen from './InvoiceSpecimen';
import './landing.css';

type LandingPageProps = {
  onSignIn: () => void;
  onStart: () => void;
};

const lineItems = [
  {
    index: '01',
    title: 'Draft it once',
    note: 'Line items, tax, discounts and your terms. The next invoice starts from the last one.',
    value: '4 min',
  },
  {
    index: '02',
    title: 'Send it clean',
    note: 'A PDF or a private link that looks like your studio, not our software.',
    value: '1 click',
  },
  {
    index: '03',
    title: 'Follow up like a person',
    note: 'Reminder drafts that sound like you wrote them. Because you did.',
    value: '0 awkward',
  },
  {
    index: '04',
    title: 'See the whole week',
    note: 'Paid, partial, overdue. One line tells you what needs attention.',
    value: '1 glance',
  },
];

const terms = [
  {
    index: '01',
    title: 'Write',
    body: 'Start with the client, add the work, choose the terms. Clarity totals it as you type.',
  },
  {
    index: '02',
    title: 'Send',
    body: 'Download a PDF or share a private link. Your logo, your color, your voice.',
  },
  {
    index: '03',
    title: 'Get paid',
    body: 'Mark it paid, partial or overdue. The workspace keeps the running balance.',
  },
];

export default function LandingPage({ onSignIn, onStart }: LandingPageProps) {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const current = document.documentElement.dataset.theme;
    setTheme(current === 'dark' ? 'dark' : 'light');
  }, []);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    try {
      localStorage.setItem('clarity.theme', next);
    } catch {
      /* storage can be blocked */
    }
    setTheme(next);
  }

  return (
    <div className="clarity-site">
      <a className="clarity-skip" href="#clarity-main">
        Skip to content
      </a>

      <header className="clarity-nav">
        <a href="#top" className="clarity-brand" aria-label="Clarity Invoice home">
          <span className="clarity-brand-mark" aria-hidden="true">
            C
          </span>
          <span>
            Clarity <span className="clarity-brand-sub">Invoice</span>
          </span>
        </a>

        <nav className="clarity-nav-links" aria-label="Primary">
          <a href="#work">The work</a>
          <a href="#terms">How it works</a>
          <a href="#plan">Plan</a>
        </nav>

        <div className="clarity-nav-actions">
          <button
            type="button"
            className="clarity-link clarity-theme-toggle"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <button type="button" className="clarity-link" onClick={onSignIn}>
            Sign in
          </button>
          <button type="button" className="clarity-button clarity-button-small" onClick={onStart}>
            Start free
          </button>
        </div>
      </header>

      <main id="clarity-main">
        <section className="clarity-hero" id="top">
          <div className="clarity-hero-meta" aria-hidden="true">
            <span>Invoice No. 001</span>
            <span>Issued today</span>
            <span>Terms: paid</span>
          </div>

          <div className="clarity-hero-grid">
            <div className="clarity-hero-copy">
              <p className="clarity-eyebrow">Invoicing for independent studios</p>
              <h1>
                Invoices that
                <br />
                <em>get paid.</em>
              </h1>
              <p className="clarity-lede">
                Clarity turns the last, worst part of a project into a clean document your client
                can pay without a follow-up email.
              </p>
              <div className="clarity-hero-actions">
                <button type="button" className="clarity-button" onClick={onStart}>
                  Start invoicing <ArrowRight size={16} aria-hidden="true" />
                </button>
                <a className="clarity-text-link" href="#sample">
                  See a sample <span aria-hidden="true">↓</span>
                </a>
              </div>
              <p className="clarity-fine">Free while we are early. No card, no setup call.</p>
            </div>

            <InvoiceSpecimen />
          </div>

          <div className="clarity-hero-foot" aria-hidden="true">
            <span>From: Clarity Studio</span>
            <span>To: your next client</span>
            <span>Total: paid on time</span>
          </div>
        </section>

        <section className="clarity-statement" aria-labelledby="clarity-statement-title">
          <p className="clarity-eyebrow">The quiet part</p>
          <h2 id="clarity-statement-title">
            “The work is the work.
            <br />
            The invoice should not be.”
          </h2>
          <p className="clarity-statement-note">
            Clarity is a small, deliberate workspace for people who would rather be making the
            thing than chasing the paperwork. It keeps the client, the work and the money in one
            calm place.
          </p>
        </section>

        <section className="clarity-ledger" id="work" aria-labelledby="clarity-work-title">
          <div className="clarity-section-head">
            <p className="clarity-eyebrow">What it removes</p>
            <h2 id="clarity-work-title">
              Four line items.
              <br />
              One less thing.
            </h2>
          </div>

          <div className="clarity-lines">
            <div className="clarity-line clarity-line-head" aria-hidden="true">
              <span>No.</span>
              <span>The work</span>
              <span>You get back</span>
            </div>
            {lineItems.map((item) => (
              <article className="clarity-line" key={item.index}>
                <span className="clarity-line-index">{item.index}</span>
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.note}</p>
                </div>
                <span className="clarity-line-value">{item.value}</span>
              </article>
            ))}
          </div>
        </section>

        <section className="clarity-terms" id="terms" aria-labelledby="clarity-terms-title">
          <div className="clarity-terms-head">
            <p className="clarity-eyebrow">Payment terms</p>
            <h2 id="clarity-terms-title">
              Net 0.
              <br />
              Net 1.
              <br />
              Net 2.
            </h2>
            <p>
              No Net 90. No collections agency. No “just circling back”. A short, clear loop
              between the work and the money.
            </p>
          </div>

          <ol className="clarity-term-list">
            {terms.map((term) => (
              <li key={term.index}>
                <span className="clarity-term-index">{term.index}</span>
                <div>
                  <h3>{term.title}</h3>
                  <p>{term.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="clarity-plan" id="plan" aria-labelledby="clarity-plan-title">
          <div>
            <p className="clarity-eyebrow">The plan</p>
            <h2 id="clarity-plan-title">
              One workspace.
              <br />
              Free while we are early.
            </h2>
          </div>
          <div className="clarity-plan-side">
            <ul>
              <li>Unlimited clients and invoices</li>
              <li>Your logo, color and invoice templates</li>
              <li>PDF export and JSON backup</li>
              <li>Private by default — your data is yours</li>
            </ul>
            <button type="button" className="clarity-button" onClick={onStart}>
              Start invoicing <ArrowRight size={16} aria-hidden="true" />
            </button>
            <p className="clarity-fine">No card. No sales call. Leave whenever you like.</p>
          </div>
        </section>

        <section className="clarity-cta" aria-labelledby="clarity-cta-title">
          <p className="clarity-eyebrow">Next invoice</p>
          <h2 id="clarity-cta-title">
            Make it the last thing
            <br />
            you have to think about.
          </h2>
          <button type="button" className="clarity-button clarity-button-light" onClick={onStart}>
            Start invoicing <ArrowRight size={16} aria-hidden="true" />
          </button>
        </section>
      </main>

      <footer className="clarity-footer">
        <div className="clarity-footer-brand">
          <span className="clarity-brand-mark" aria-hidden="true">
            C
          </span>
          <span>Clarity Invoice</span>
        </div>
        <p>A quieter way to get paid.</p>
        <div className="clarity-footer-actions">
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
          <button type="button" onClick={onSignIn}>
            Sign in
          </button>
          <button type="button" onClick={onStart}>
            Start free
          </button>
        </div>
      </footer>
    </div>
  );
}
