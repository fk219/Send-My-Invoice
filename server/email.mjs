import { summarizeInvoice } from "./invoice-total.mjs";

/**
 * Transactional email for Clarity.
 *
 * Uses the Resend HTTP API directly so the serverless bundle stays small and
 * one missing email provider can never take down signup or password reset.
 */
const RESEND_ENDPOINT = process.env.RESEND_ENDPOINT || "https://api.resend.com/emails";
const FROM = process.env.EMAIL_FROM || "Clarity <no-reply@fkodelabs.com>";
const APP_URL = (process.env.APP_URL || "http://localhost:8787").replace(/\/+$/, "");

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function shell({ heading, body, action, note }) {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#f3f0e7;color:#141410;font-family:Georgia,'Times New Roman',serif">
    <div style="display:none;max-height:0;overflow:hidden">${escapeHtml(note)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f0e7;padding:40px 16px">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fffdf7;border:1px solid #d9d3c3">
            <tr>
              <td style="padding:28px 32px 0">
                <span style="display:inline-block;width:26px;height:26px;line-height:26px;text-align:center;background:#141410;color:#d7f27a;font-family:Arial,sans-serif;font-weight:700">C</span>
                <span style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#6b6455;padding-left:10px">Clarity Invoice</span>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 32px 8px">
                <h1 style="margin:0;font-size:30px;line-height:1.15;font-weight:400;letter-spacing:-.02em">${escapeHtml(heading)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:10px 32px 0;font-family:Arial,sans-serif;font-size:15px;line-height:1.65;color:#3f3a2f">
                ${body}
              </td>
            </tr>
            <tr>
              <td style="padding:26px 32px 30px">
                <a href="${action.href}" style="display:inline-block;background:#141410;color:#ffffff;text-decoration:none;font-family:Arial,sans-serif;font-size:13px;letter-spacing:.06em;text-transform:uppercase;padding:14px 22px">${escapeHtml(action.label)}</a>
                <p style="margin:18px 0 0;font-family:'Courier New',monospace;font-size:11px;line-height:1.6;color:#8a8272;word-break:break-all">${escapeHtml(action.href)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 24px;border-top:1px solid #e6e0d1;font-family:Arial,sans-serif;font-size:11px;line-height:1.6;color:#8a8272">
                ${escapeHtml(note)} If you did not request this, you can ignore this email.
              </td>
            </tr>
          </table>
          <p style="margin:18px 0 0;font-family:Arial,sans-serif;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#8a8272">Clarity Invoice · fkodelabs.com</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function sendEmail({ to, subject, html, text }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.info("[email skipped: RESEND_API_KEY missing]", { to, subject });
    return { skipped: true };
  }
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: FROM, to: [to], subject, html, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("[email failed]", response.status, detail.slice(0, 400));
      return { skipped: false, delivered: false };
    }
    const payload = await response.json().catch(() => ({}));
    return { skipped: false, delivered: true, id: payload?.id || null };
  } catch (error) {
    console.error("[email failed]", error?.message || error);
    return { skipped: false, delivered: false };
  }
}

export async function sendVerificationEmail(to, name, token) {
  const link = `${APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: "Confirm your Clarity email",
    html: shell({
      heading: "Confirm your address.",
      body: `<p style="margin:0">Hi ${escapeHtml(name || "there")},</p>
        <p style="margin:14px 0 0">Your Clarity workspace is ready. Confirm this email address so password reset and invoice delivery always reach you.</p>
        <p style="margin:14px 0 0">The link stays valid for 24 hours.</p>`,
      action: { href: link, label: "Confirm email" },
      note: "Confirm your Clarity email address. This link expires in 24 hours.",
    }),
    text: `Hi ${name || "there"},\n\nConfirm your Clarity email address:\n${link}\n\nThis link expires in 24 hours.`,
  });
}

export async function sendPasswordResetEmail(to, name, token) {
  const link = `${APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: "Reset your Clarity password",
    html: shell({
      heading: "Choose a new password.",
      body: `<p style="margin:0">Hi ${escapeHtml(name || "there")},</p>
        <p style="margin:14px 0 0">Someone asked to reset the password for this Clarity account. Choose a new one below; every signed-in device will be signed out.</p>
        <p style="margin:14px 0 0">The link stays valid for 60 minutes and can only be used once.</p>`,
      action: { href: link, label: "Reset password" },
      note: "Reset your Clarity password. This link expires in 60 minutes.",
    }),
    text: `Hi ${name || "there"},\n\nReset your Clarity password:\n${link}\n\nThis link expires in 60 minutes and can only be used once.`,
  });
}

function money(value, currency) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 2,
    }).format(Number(value) || 0);
  } catch {
    return `${currency || "USD"} ${(Number(value) || 0).toFixed(2)}`;
  }
}

export async function sendInvoiceReminderEmail(to, clientName, details) {
  const totals = summarizeInvoice(details.invoice);
  const total = money(totals.total, details.currency);
  const balance = money(totals.balance, details.currency);
  const link = details.url;
  const business = details.businessName || "your invoice";
  const offsetDays = Number(details.offsetDays) || 0;
  const dueLine =
    offsetDays < 0
      ? `is due on ${escapeHtml(details.dueDate)}`
      : offsetDays === 0
        ? `is due today, ${escapeHtml(details.dueDate)}`
        : `was due on ${escapeHtml(details.dueDate)}`;
  return sendEmail({
    to,
    subject:
      offsetDays < 0
        ? `Upcoming: invoice ${details.number} from ${business}`
        : `Reminder: invoice ${details.number} from ${business}`,
    html: shell({
      heading: offsetDays < 0 ? "A heads-up before it is due." : "A friendly reminder.",
      body: `<p style="margin:0">Hi ${escapeHtml(clientName || "there")},</p>
        <p style="margin:14px 0 0">Invoice <strong>${escapeHtml(details.number)}</strong> for ${escapeHtml(total)} ${dueLine}. The balance now is <strong>${escapeHtml(balance)}</strong>.</p>
        <p style="margin:14px 0 0">You can view, print or save the invoice from the link below.</p>
        <p style="margin:14px 0 0">If payment is already on its way, thank you — please ignore this note.</p>`,
      action: { href: link, label: "View the invoice" },
      note: `A reminder from ${business}.`,
    }),
    text: `Hi ${clientName || "there"},\n\nInvoice ${details.number} for ${total} ${offsetDays < 0 ? `is due on ${details.dueDate}` : offsetDays === 0 ? `is due today, ${details.dueDate}` : `was due on ${details.dueDate}`}. Balance: ${balance}.\n\nView the invoice:\n${link}\n\nIf payment is already on its way, thank you — please ignore this note.\n\n${business}`,
  });
}

export async function sendWorkspaceInviteEmail(
  to,
  memberName,
  ownerName,
  role,
  { pending = false, url } = {},
) {
  const link = url || `${APP_URL}/`;
  const greeting = memberName ? `Hi ${escapeHtml(memberName)},` : "Hi there,";
  const action = pending ? "Join the workspace" : "Open Clarity";
  const body = pending
    ? `<p style="margin:0">${greeting}</p>
        <p style="margin:14px 0 0"><strong>${escapeHtml(ownerName || "A Clarity owner")}</strong> invited you to join their Clarity workspace as <strong>${escapeHtml(role)}</strong>.</p>
        <p style="margin:14px 0 0">Create your Clarity account with <strong>${escapeHtml(to)}</strong> and the invitation will be waiting. This link expires in seven days.</p>`
    : `<p style="margin:0">${greeting}</p>
        <p style="margin:14px 0 0"><strong>${escapeHtml(ownerName || "A Clarity owner")}</strong> added you as <strong>${escapeHtml(role)}</strong> in their Clarity workspace.</p>
        <p style="margin:14px 0 0">Sign in with this email address, then use the workspace switcher in the sidebar to open their workspace. Your own workspace stays available.</p>`;

  return sendEmail({
    to,
    subject: pending
      ? `${ownerName || "A Clarity owner"} invited you to Clarity`
      : `${ownerName || "A Clarity owner"} added you to a Clarity workspace`,
    html: shell({
      heading: pending ? "You have an invitation." : "You have a workspace.",
      body,
      action: { href: link, label: action },
      note: pending
        ? "This invitation expires in seven days."
        : "You can leave the workspace at any time from the Team page.",
    }),
    text: pending
      ? `Hi ${memberName || "there"},\n\n${ownerName || "A Clarity owner"} invited you to join their Clarity workspace as ${role}.\n\nCreate your Clarity account with ${to} and the invitation will be waiting. This link expires in seven days:\n${link}`
      : `Hi ${memberName || "there"},\n\n${ownerName || "A Clarity owner"} added you as ${role} in their Clarity workspace.\n\nSign in at ${link}, then switch to their workspace from the sidebar. Your own workspace stays available.`,
  });
}

export async function sendOpsAlertEmail(subject, detail) {
  const to = process.env.ALERT_EMAIL;
  if (!to) {
    console.error("[alert skipped: ALERT_EMAIL missing]", subject, detail);
    return { skipped: true };
  }
  return sendEmail({
    to,
    subject: `[Clarity] ${subject}`,
    html: shell({
      heading: "Service alert.",
      body: `<p style="margin:0"><strong>${escapeHtml(subject)}</strong></p>
        <pre style="margin:14px 0 0;white-space:pre-wrap;font-family:'Courier New',monospace;font-size:11px;line-height:1.6;color:#3f3a2f">${escapeHtml(detail)}</pre>`,
      action: { href: `${APP_URL}/api/health`, label: "Check health" },
      note: "Automated Clarity health check.",
    }),
    text: `[Clarity] ${subject}\n\n${detail}`,
  });
}
