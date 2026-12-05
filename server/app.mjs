/**
 * Clarity Invoice — SaaS API and static host.
 *
 * One Node process serves the Vite build and the JSON API. Postgres is the
 * source of truth; every business query is scoped to the session user.
 */
import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import { Pool, types } from "pg";
import { z } from "zod";
import { attachDatabasePool } from "@vercel/functions";
import {
  sendInvoiceReminderEmail,
  sendOpsAlertEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendWorkspaceInviteEmail,
} from "./email.mjs";
import { verifySvixSignature } from "./svix.mjs";
import { dbRateLimit } from "./rate-limit.mjs";
import { summarizeInvoice } from "./invoice-total.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 8787);
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/+$/, "");
const RESEND_API_BASE = (process.env.RESEND_API_BASE || "https://api.resend.com").replace(/\/+$/, "");
const COOKIE = "clarity_session";
const WORKSPACE_COOKIE = "clarity_workspace";
const SESSION_DAYS = 30;
const IS_PROD = process.env.NODE_ENV === "production";
const SECURE_COOKIE = APP_URL.startsWith("https://");

// pg turns `date` columns into a local-midnight Date. Converting that to UTC
// can shift the calendar day in timezones ahead of UTC. Keep date-only columns
// as ISO strings so schedules and due dates do not move by a day.
types.setTypeParser(1082, (value) => value);

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  ssl: /sslmode=require|neon\.tech|render\.com|supabase\.co/.test(connectionString)
    ? { rejectUnauthorized: false }
    : undefined,
  max: process.env.VERCEL ? 3 : 10,
});

if (process.env.VERCEL) attachDatabasePool(pool);

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: ["'self'", "https://generativelanguage.googleapis.com"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(IS_PROD ? { upgradeInsecureRequests: [] } : { upgradeInsecureRequests: null }),
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    hsts: IS_PROD ? { maxAge: 31_536_000, includeSubDomains: true, preload: true } : false,
  }),
);
app.use(
  express.json({
    limit: "6mb",
    verify: (req, _res, buffer) => {
      if (req.originalUrl?.startsWith("/api/webhooks/")) {
        req.rawBody = Buffer.from(buffer);
      }
    },
  }),
);
app.use(cookieParser());
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const asyncRoute = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

function hashToken(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function randomToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function isoDate(value) {
  return new Date(value).toISOString().slice(0, 10);
}

function error(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function syncReminderStatus(reminder) {
  const apiKey = process.env.RESEND_READ_API_KEY;
  if (!apiKey) return { skipped: true, status: reminder.last_event || null };

  try {
    const response = await fetch(
      `${RESEND_API_BASE}/emails/${encodeURIComponent(reminder.resend_id)}`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      await pool
        .query("update invoice_reminders set checked_at=now() where id=$1", [reminder.id])
        .catch(() => {});
      return { ok: false, httpStatus: response.status, status: reminder.last_event || null };
    }

    const data = await response.json();
    const event = String(data.last_event || data.status || "sent").replace(/^email\./, "");
    await pool.query(
      `update invoice_reminders
       set last_event=$2, last_event_at=now(), checked_at=now()
       where id=$1`,
      [reminder.id, event],
    );
    return { ok: true, status: event };
  } catch (statusError) {
    await pool
      .query("update invoice_reminders set checked_at=now() where id=$1", [reminder.id])
      .catch(() => {});
    return {
      ok: false,
      error: statusError?.message || String(statusError),
      status: reminder.last_event || null,
    };
  }
}

function addDaysToDate(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function dayGap(start, end) {
  const diff = Math.round(
    (Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / 86_400_000,
  );
  return Number.isFinite(diff) && diff > 0 ? diff : 14;
}

function addFrequency(iso, frequency) {
  const date = new Date(`${iso}T00:00:00.000Z`);
  if (frequency === "weekly") date.setUTCDate(date.getUTCDate() + 7);
  else if (frequency === "quarterly") date.setUTCMonth(date.getUTCMonth() + 3);
  else date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

async function nextInvoiceNumber(db, userId, format, issueDate) {
  const template = format || "INV-{YYYY}-{NNNN}";
  const date = new Date(`${issueDate}T00:00:00.000Z`);
  const year = String(date.getUTCFullYear());
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const marker = template.indexOf("{NNNN}");
  const before = (marker >= 0 ? template.slice(0, marker) : template)
    .replaceAll("{YYYY}", year)
    .replaceAll("{MM}", month);
  const after = marker >= 0 ? template.slice(marker + 6) : "";
  const prefixPattern = `${before.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
  const { rows } = await db.query(
    "select number from invoices where user_id = $1 and number like $2",
    [userId, prefixPattern],
  );
  let max = 0;
  for (const row of rows) {
    const raw = row.number.slice(before.length, row.number.length - after.length);
    const value = Number.parseInt(raw, 10);
    if (Number.isFinite(value) && value > max) max = value;
  }
  const padding = template.includes("{NNNN}") ? 4 : 2;
  for (let attempt = 1; attempt <= 9; attempt += 1) {
    const candidate = `${before}${String(max + attempt).padStart(padding, "0")}${after}`;
    const exists = await db.query("select 1 from invoices where user_id = $1 and number = $2", [
      userId,
      candidate,
    ]);
    if (!exists.rowCount) return candidate;
  }
  throw new Error("Could not allocate the next invoice number.");
}

function recurrenceFromRow(row) {
  if (!row?.frequency) return null;
  return {
    frequency: row.frequency,
    nextRunDate: isoDate(row.next_run_date),
    active: Boolean(row.active),
  };
}

function uniqueViolation(e) {
  return e?.code === "23505" || /duplicate key|unique constraint/i.test(String(e?.message || ""));
}

function invoiceConflict(e) {
  const text = `${e?.constraint || ""} ${e?.message || ""}`;
  if (/pkey/i.test(text)) return error(409, "An invoice with that id already exists.");
  return error(409, "That invoice number is already used.");
}

function assertSameOrigin(req) {
  const origin = req.get("origin");
  if (!origin) return;
  const allowed = new Set([APP_URL, `${req.protocol}://${req.get("host")}`]);
  if (!allowed.has(origin)) throw error(403, "Invalid request origin");
}

async function createSession(req, res, userId) {
  const raw = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await pool.query(
    `insert into sessions (id, user_id, token_hash, user_agent, ip, expires_at)
     values ($1,$2,$3,$4,$5,$6)`,
    [
      crypto.randomUUID(),
      userId,
      hashToken(raw),
      String(req.get("user-agent") || "").slice(0, 300),
      String(req.ip || "").slice(0, 80),
      expiresAt,
    ],
  );
  res.cookie(COOKIE, raw, {
    httpOnly: true,
    sameSite: "lax",
    secure: SECURE_COOKIE,
    maxAge: SESSION_DAYS * 86_400_000,
    path: "/",
  });
}

async function currentUser(req) {
  const raw = req.cookies?.[COOKIE];
  if (!raw || typeof raw !== "string") return null;
  const { rows } = await pool.query(
    `select u.id, u.email, u.name, u.email_verified_at, s.id as session_id,
            wm.owner_id as shared_owner_id, wm.role as shared_role
     from sessions s
     join users u on u.id = s.user_id
     left join workspace_members wm on wm.member_id = u.id
     where s.token_hash = $1 and s.expires_at > now()
     limit 1`,
    [hashToken(raw)],
  );
  const row = rows[0];
  if (!row) return null;

  const requested = req.cookies?.[WORKSPACE_COOKIE];
  let workspaceOwnerId = row.id;
  let workspaceRole = "owner";
  if (row.shared_owner_id && requested === row.shared_owner_id && row.shared_role) {
    workspaceOwnerId = row.shared_owner_id;
    workspaceRole = row.shared_role;
  }

  return {
    ...row,
    workspace_owner_id: workspaceOwnerId,
    workspace_role: workspaceRole,
  };
}

function workspaceId(req) {
  return req.user.workspace_owner_id || req.user.id;
}

const requireEditor = (req, res, next) => {
  if (req.user.workspace_role === "viewer") {
    return res.status(403).json({ error: "This workspace is view-only for your account." });
  }
  next();
};

const requireOwner = (req, res, next) => {
  if (req.user.workspace_role !== "owner") {
    return res.status(403).json({ error: "Only the workspace owner can do that." });
  }
  next();
};

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    emailVerified: Boolean(user.email_verified_at),
    workspace: {
      ownerId: user.workspace_owner_id || user.id,
      role: user.workspace_role || "owner",
    },
  };
}

const requireAuth = asyncRoute(async (req, res, next) => {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: "Sign in first." });
  req.user = user;
  next();
});

/* ------------------------------------------------------------------ */
/* Validation                                                         */
/* ------------------------------------------------------------------ */

const Signup = z.object({
  name: z.string().trim().min(2, "Tell us your name.").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email.").max(200),
  password: z.string().min(10, "Use at least 10 characters.").max(200),
});

const Login = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email."),
  password: z.string().min(1).max(200),
});

const ClientInput = z.object({
  name: z.string().trim().min(1, "Client name is required.").max(160),
  email: z.string().trim().toLowerCase().email("Enter a valid email.").max(200),
  address: z.string().trim().max(500).default(""),
});

const LineItem = z
  .object({
    id: z.string().min(1).max(100),
    description: z.string().max(300).default(""),
    details: z.string().max(1000).optional(),
    quantity: z.number().finite().min(0).max(1_000_000),
    unitPrice: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
    taxable: z.boolean().optional(),
  })
  .passthrough();

const InvoiceInput = z
  .object({
    id: z.string().min(1).max(100),
    number: z.string().min(1).max(80),
    clientId: z.string().max(100).optional().default(""),
    issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    status: z.enum(["draft", "sent", "paid", "overdue", "partial"]).default("draft"),
    currency: z.string().min(1).max(8).default("USD"),
    items: z.array(LineItem).min(1).max(200),
    taxType: z.enum(["percent", "amount"]).optional().default("percent"),
    taxValue: z.number().finite().optional().default(0),
    discountType: z.enum(["percent", "amount"]).optional().default("percent"),
    discountValue: z.number().finite().optional().default(0),
    shipping: z.number().finite().optional().default(0),
    amountPaid: z.number().finite().optional().default(0),
    template: z.string().max(40).optional(),
    layout: z.enum(["portrait", "landscape"]).optional(),
    paymentLink: z.string().max(2000).optional(),
    notes: z.string().max(2000).optional(),
    terms: z.string().max(2000).optional(),
    poNumber: z.string().max(120).optional(),
    labels: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();

const ProfileInput = z.record(z.string(), z.unknown());

const RecurrenceInput = z.object({
  frequency: z.enum(["weekly", "monthly", "quarterly"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const TeamInviteInput = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email.").max(200),
  role: z.enum(["editor", "viewer"]),
});

const TeamRoleInput = z.object({ role: z.enum(["editor", "viewer"]) });

const AcceptInviteInput = z.object({
  token: z.string().trim().min(10).max(200),
});

const INVITE_DAYS = 7;

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw error(400, result.error.issues[0]?.message || "Invalid request.");
  }
  return result.data;
}

function defaultProfile(user) {
  return {
    id: user.id,
    name: user.name || "",
    email: user.email,
    address: "",
    logoUrl: "",
    brandColor: "#4f46e5",
    currency: "USD",
    defaultPaymentLink: "",
    invoiceFormat: "INV-{YYYY}-{NNNN}",
    fontFamily: "sans",
    website: "",
    autoReminders: false,
    reminderOffsets: [0, 7],
  };
}

/* ------------------------------------------------------------------ */
/* Auth                                                               */
/* ------------------------------------------------------------------ */

const authLimiter = dbRateLimit(pool, {
  prefix: "signup",
  limit: 10,
  windowMs: 15 * 60 * 1000,
  message: "Too many accounts from this connection. Try again later.",
});

const loginLimiter = dbRateLimit(pool, {
  prefix: "login",
  limit: 40,
  windowMs: 15 * 60 * 1000,
  message: "Too many sign-in attempts. Try again in a few minutes.",
});

const forgotLimiter = dbRateLimit(pool, {
  prefix: "forgot-password",
  limit: 6,
  windowMs: 15 * 60 * 1000,
  message: "Too many reset requests. Try again later.",
});

const resetLimiter = dbRateLimit(pool, {
  prefix: "reset-password",
  limit: 12,
  windowMs: 15 * 60 * 1000,
});

const verifyLimiter = dbRateLimit(pool, {
  prefix: "verify-email",
  limit: 30,
  windowMs: 15 * 60 * 1000,
});

const resendLimiter = dbRateLimit(pool, {
  prefix: "resend-verification",
  limit: 5,
  windowMs: 60 * 60 * 1000,
  message: "That address has asked for several emails. Try again in an hour.",
});

const publicInvoiceLimiter = dbRateLimit(pool, {
  prefix: "public-invoice",
  limit: 120,
  windowMs: 15 * 60 * 1000,
  message: "Too many invoice views from this connection. Try again shortly.",
});

const reminderLimiter = dbRateLimit(pool, {
  prefix: "invoice-reminder",
  limit: 10,
  windowMs: 60 * 60 * 1000,
  identify: (req) => `${req.user?.id || req.ip}:${req.params.id}`,
  message: "This invoice has had several reminders recently. Try again later.",
});

const deleteAccountLimiter = dbRateLimit(pool, {
  prefix: "delete-account",
  limit: 5,
  windowMs: 60 * 60 * 1000,
  message: "Too many account-deletion attempts. Try again later.",
});

const teamInviteLimiter = dbRateLimit(pool, {
  prefix: "team-invite",
  limit: 20,
  windowMs: 60 * 60 * 1000,
  message: "Too many invitations from this account. Try again later.",
});

const TOKEN_MINUTES = { verify_email: 24 * 60, reset_password: 60 };

async function issueAuthToken(userId, kind) {
  const raw = randomToken();
  await pool.query(
    "update auth_tokens set used_at = now() where user_id = $1 and kind = $2 and used_at is null",
    [userId, kind],
  );
  await pool.query(
    `insert into auth_tokens (id, user_id, kind, token_hash, expires_at)
     values ($1,$2,$3,$4, now() + make_interval(mins => $5))`,
    [crypto.randomUUID(), userId, kind, hashToken(raw), TOKEN_MINUTES[kind]],
  );
  return raw;
}

async function consumeAuthToken(raw, kind) {
  if (!raw || typeof raw !== "string") {
    throw error(400, "This link is invalid or has expired.");
  }
  const { rows } = await pool.query(
    `update auth_tokens set used_at = now()
     where token_hash = $1 and kind = $2 and used_at is null and expires_at > now()
     returning user_id`,
    [hashToken(raw), kind],
  );
  if (!rows[0]) throw error(400, "This link is invalid or has expired.");
  return rows[0].user_id;
}

const TokenInput = z.object({ token: z.string().min(10).max(500) });
const ForgotInput = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email.").max(200),
});
const ResetInput = z.object({
  token: z.string().min(10).max(500),
  password: z.string().min(10, "Use at least 10 characters.").max(200),
});

app.get(
  "/api/auth/me",
  asyncRoute(async (req, res) => {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: "Not signed in." });
    res.json({ user: publicUser(user) });
  }),
);

app.post(
  "/api/auth/signup",
  authLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(Signup, req.body);
    const existing = await pool.query("select 1 from users where email = $1", [input.email]);
    if (existing.rowCount) throw error(409, "An account with that email already exists.");

    const user = { id: crypto.randomUUID(), email: input.email, name: input.name };
    const passwordHash = await bcrypt.hash(input.password, 12);

    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(
        "insert into users (id, email, password_hash, name, email_verified_at) values ($1,$2,$3,$4,null)",
        [user.id, user.email, passwordHash, user.name],
      );
      const profile = defaultProfile(user);
      await client.query("insert into profiles (user_id, data) values ($1,$2)", [
        user.id,
        JSON.stringify(profile),
      ]);
      await client.query("commit");
    } catch (e) {
      await client.query("rollback").catch(() => {});
      if (uniqueViolation(e)) throw error(409, "An account with that email already exists.");
      throw e;
    } finally {
      client.release();
    }

    const token = await issueAuthToken(user.id, "verify_email");
    const delivery = await sendVerificationEmail(user.email, user.name, token);

    await createSession(req, res, user.id);
    res.status(201).json({
      user: { ...user, emailVerified: false },
      verificationSent: Boolean(delivery.delivered),
    });
  }),
);

app.post(
  "/api/auth/login",
  loginLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(Login, req.body);
    const { rows } = await pool.query(
      "select id, email, name, password_hash, email_verified_at from users where email = $1 limit 1",
      [input.email],
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
      throw error(401, "Email or password is incorrect.");
    }
    await pool.query("delete from sessions where expires_at < now()");
    await createSession(req, res, user.id);
    res.clearCookie(WORKSPACE_COOKIE, { path: "/" });
    res.json({ user: publicUser(user) });
  }),
);

app.post(
  "/api/auth/logout",
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const raw = req.cookies?.[COOKIE];
    if (raw) await pool.query("delete from sessions where token_hash = $1", [hashToken(raw)]);
    res.clearCookie(COOKIE, { path: "/" });
    res.clearCookie(WORKSPACE_COOKIE, { path: "/" });
    res.json({ ok: true });
  }),
);

app.post(
  "/api/auth/verify-email",
  verifyLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(TokenInput, req.body);
    const userId = await consumeAuthToken(input.token, "verify_email");
    await pool.query(
      "update users set email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $1",
      [userId],
    );
    res.json({ ok: true });
  }),
);

app.post(
  "/api/auth/verify-email/resend",
  requireAuth,
  resendLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    if (req.user.email_verified_at) return res.json({ ok: true, alreadyVerified: true });
    const token = await issueAuthToken(req.user.id, "verify_email");
    const delivery = await sendVerificationEmail(req.user.email, req.user.name, token);
    res.json({ ok: true, sent: Boolean(delivery.delivered) });
  }),
);

app.post(
  "/api/auth/forgot-password",
  forgotLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(ForgotInput, req.body);
    // Always answer the same way so this route cannot be used to discover
    // which addresses have an account.
    const { rows } = await pool.query("select id, email, name from users where email = $1", [
      input.email,
    ]);
    if (rows[0]) {
      const token = await issueAuthToken(rows[0].id, "reset_password");
      await sendPasswordResetEmail(rows[0].email, rows[0].name, token);
    }
    res.json({ ok: true, message: "If that email has an account, a reset link is on its way." });
  }),
);

app.post(
  "/api/auth/reset-password",
  resetLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(ResetInput, req.body);
    const userId = await consumeAuthToken(input.token, "reset_password");
    const passwordHash = await bcrypt.hash(input.password, 12);
    await pool.query(
      `update users
       set password_hash = $2, email_verified_at = coalesce(email_verified_at, now()), updated_at = now()
       where id = $1`,
      [userId, passwordHash],
    );
    // A reset revokes every existing session, including any attacker's.
    await pool.query("delete from sessions where user_id = $1", [userId]);
    res.json({ ok: true });
  }),
);

app.delete(
  "/api/account",
  requireAuth,
  deleteAccountLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(
      z.object({
        password: z.string().min(1).max(200),
        confirm: z.literal("DELETE"),
      }),
      req.body,
    );
    const { rows } = await pool.query("select password_hash from users where id = $1", [
      req.user.id,
    ]);
    if (!rows[0] || !(await bcrypt.compare(input.password, rows[0].password_hash))) {
      throw error(401, "Password is incorrect.");
    }
    await pool.query("delete from users where id = $1", [req.user.id]);
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Workspace                                                          */
/* ------------------------------------------------------------------ */

app.get(
  "/api/bootstrap",
  requireAuth,
  asyncRoute(async (req, res) => {
    const ownerId = workspaceId(req);
    const [profile, clients, invoices, ownerUser, workspaceRows] = await Promise.all([
      pool.query("select data from profiles where user_id = $1", [ownerId]),
      pool.query(
        "select id, name, email, address from clients where user_id = $1 order by created_at asc",
        [ownerId],
      ),
      pool.query(
        `select i.data, i.last_reminded_at, i.reminder_count,
                r.frequency, r.next_run_date, r.active,
                ev.type as last_reminder_event
         from invoices i
         left join recurring_invoices r
           on r.user_id = i.user_id and r.source_invoice_id = i.id
         left join lateral (
           select r.last_event as type
           from invoice_reminders r
           where r.user_id = i.user_id and r.invoice_id = i.id and r.last_event is not null
           order by r.sent_at desc
           limit 1
         ) ev on true
         where i.user_id = $1
         order by i.created_at desc`,
        [ownerId],
      ),
      pool.query("select name, email from users where id = $1", [ownerId]),
      pool.query(
        `select $1::uuid as owner_id, 'owner'::text as role, u.name as owner_name, p.data as profile
         from users u
         left join profiles p on p.user_id = u.id
         where u.id = $1
         union all
         select wm.owner_id, wm.role, u.name as owner_name, p.data as profile
         from workspace_members wm
         join users u on u.id = wm.owner_id
         left join profiles p on p.user_id = wm.owner_id
         where wm.member_id = $1
         order by role desc`,
        [req.user.id],
      ),
    ]);

    const owner = ownerUser.rows[0] || { name: req.user.name, email: req.user.email };
    const ownerProfile =
      profile.rows[0]?.data ??
      defaultProfile({ id: ownerId, name: owner.name, email: owner.email });
    const workspaces = workspaceRows.rows.map((row) => ({
      ownerId: row.owner_id,
      role: row.role,
      ownerName: row.owner_name,
      businessName: row.profile?.name || row.owner_name,
    }));

    res.json({
      user: publicUser(req.user),
      profile: ownerProfile,
      clients: clients.rows,
      invoices: invoices.rows.map((row) => ({
        ...row.data,
        lastRemindedAt: row.last_reminded_at,
        reminderCount: row.reminder_count,
        reminderStatus: row.last_reminder_event ?? null,
        recurrence: recurrenceFromRow(row),
      })),
      workspace: {
        ownerId,
        role: req.user.workspace_role,
        ownerName: owner.name,
        businessName: ownerProfile.name || owner.name,
      },
      workspaces,
    });
  }),
);

app.put(
  "/api/profile",
  requireAuth,
  requireOwner,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const data = parse(ProfileInput, req.body);
    const ownerId = workspaceId(req);
    const next = { ...data, id: ownerId };
    await pool.query(
      `insert into profiles (user_id, data, updated_at) values ($1,$2,now())
       on conflict (user_id) do update set data = excluded.data, updated_at = now()`,
      [ownerId, JSON.stringify(next)],
    );
    res.json({ profile: next });
  }),
);

app.get(
  "/api/team",
  requireAuth,
  asyncRoute(async (req, res) => {
    const ownerId = workspaceId(req);
    const isOwner = req.user.workspace_role === "owner";
    const [owner, members, invites] = await Promise.all([
      pool.query("select id, email, name from users where id = $1", [ownerId]),
      pool.query(
        `select wm.member_id as id, u.email, u.name, wm.role, wm.created_at
         from workspace_members wm
         join users u on u.id = wm.member_id
         where wm.owner_id = $1
         order by wm.created_at asc`,
        [ownerId],
      ),
      isOwner
        ? pool.query(
            `select id, email, role, expires_at, created_at
             from workspace_invites
             where owner_id = $1 and accepted_at is null and expires_at > now()
             order by created_at asc`,
            [ownerId],
          )
        : Promise.resolve({ rows: [] }),
    ]);
    res.json({
      workspace: { ownerId, role: req.user.workspace_role },
      owner: owner.rows[0] ?? null,
      members: members.rows,
      invites: invites.rows,
    });
  }),
);

app.post(
  "/api/team/invite",
  requireAuth,
  requireOwner,
  teamInviteLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(TeamInviteInput, req.body);
    const ownerId = workspaceId(req);

    const owner = await pool.query(
      `select u.name, p.data->>'name' as business_name
       from users u left join profiles p on p.user_id = u.id
       where u.id = $1`,
      [ownerId],
    );
    const ownerName = owner.rows[0]?.business_name || owner.rows[0]?.name || "A Clarity owner";

    const alreadyMember = await pool.query(
      `select 1 from workspace_members wm
       join users u on u.id = wm.member_id
       where wm.owner_id = $1 and lower(u.email) = lower($2)`,
      [ownerId, input.email],
    );
    if (alreadyMember.rowCount) {
      throw error(409, "That person is already in this workspace.");
    }

    const { rows } = await pool.query(
      "select id, email, name from users where lower(email) = lower($1)",
      [input.email],
    );
    const member = rows[0];

    if (member) {
      if (member.id === ownerId) throw error(400, "That is already the workspace owner.");
      const membership = await pool.query(
        "select owner_id from workspace_members where member_id = $1 limit 1",
        [member.id],
      );
      if (membership.rowCount) {
        throw error(409, "That person already belongs to another workspace.");
      }

      await pool.query(
        `insert into workspace_members (owner_id, member_id, role)
         values ($1,$2,$3)`,
        [ownerId, member.id, input.role],
      );
      await pool.query(
        "delete from workspace_invites where owner_id = $1 and lower(email) = lower($2) and accepted_at is null",
        [ownerId, input.email],
      );

      const delivery = await sendWorkspaceInviteEmail(
        member.email,
        member.name,
        ownerName,
        input.role,
      );

      return res.status(201).json({
        pending: false,
        member: { id: member.id, email: member.email, name: member.name, role: input.role },
        emailed: Boolean(delivery.delivered),
      });
    }

    const rawToken = randomToken();
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
    const existing = await pool.query(
      `select id from workspace_invites
       where owner_id = $1 and lower(email) = lower($2) and accepted_at is null
       limit 1`,
      [ownerId, input.email],
    );

    let inviteId;
    if (existing.rows[0]) {
      inviteId = existing.rows[0].id;
      await pool.query(
        `update workspace_invites
         set role=$3, token_hash=$4, expires_at=$5
         where id=$1 and owner_id=$2`,
        [inviteId, ownerId, input.role, hashToken(rawToken), expiresAt],
      );
    } else {
      inviteId = crypto.randomUUID();
      await pool.query(
        `insert into workspace_invites (id, owner_id, email, role, token_hash, expires_at)
         values ($1,$2,$3,$4,$5,$6)`,
        [inviteId, ownerId, input.email, input.role, hashToken(rawToken), expiresAt],
      );
    }

    const url = `${APP_URL}/accept-invite?token=${rawToken}`;
    const delivery = await sendWorkspaceInviteEmail(input.email, "", ownerName, input.role, {
      pending: true,
      url,
    });

    res.status(201).json({
      pending: true,
      invite: {
        id: inviteId,
        email: input.email,
        role: input.role,
        expiresAt,
      },
      url,
      emailed: Boolean(delivery.delivered),
    });
  }),
);

app.delete(
  "/api/team/invites/:id",
  requireAuth,
  requireOwner,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rowCount } = await pool.query(
      "delete from workspace_invites where id=$1 and owner_id=$2 and accepted_at is null",
      [req.params.id, workspaceId(req)],
    );
    if (!rowCount) throw error(404, "Invitation not found.");
    res.json({ ok: true });
  }),
);

app.get(
  "/api/team/invite/:token",
  asyncRoute(async (req, res) => {
    const { token } = parse(AcceptInviteInput, { token: req.params.token });
    const { rows } = await pool.query(
      `select wi.email, wi.role, wi.expires_at,
              u.name as owner_name, p.data->>'name' as workspace_name
       from workspace_invites wi
       join users u on u.id = wi.owner_id
       left join profiles p on p.user_id = wi.owner_id
       where wi.token_hash = $1 and wi.accepted_at is null and wi.expires_at > now()
       limit 1`,
      [hashToken(token)],
    );
    if (!rows[0]) throw error(404, "This invitation has expired or already been used.");
    const invite = rows[0];
    res.json({
      invite: {
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expires_at,
        ownerName: invite.owner_name,
        workspaceName: invite.workspace_name || invite.owner_name,
      },
    });
  }),
);

app.post(
  "/api/team/accept",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { token } = parse(AcceptInviteInput, req.body);
    const client = await pool.connect();
    try {
      await client.query("begin");
      const { rows } = await client.query(
        `select * from workspace_invites
         where token_hash = $1 and accepted_at is null and expires_at > now()
         for update`,
        [hashToken(token)],
      );
      const invite = rows[0];
      if (!invite) throw error(404, "This invitation has expired or already been used.");
      if (invite.email.toLowerCase() !== req.user.email.toLowerCase()) {
        throw error(403, "This invitation was sent to a different email address.");
      }
      if (invite.owner_id === req.user.id) {
        throw error(400, "You already own this workspace.");
      }

      const existing = await client.query(
        "select owner_id from workspace_members where member_id = $1 limit 1",
        [req.user.id],
      );
      if (existing.rowCount && existing.rows[0].owner_id !== invite.owner_id) {
        throw error(409, "You already belong to another shared workspace.");
      }

      if (!existing.rowCount) {
        await client.query(
          `insert into workspace_members (owner_id, member_id, role)
           values ($1,$2,$3)`,
          [invite.owner_id, req.user.id, invite.role],
        );
      } else {
        await client.query(
          "update workspace_members set role=$3, updated_at=now() where owner_id=$1 and member_id=$2",
          [invite.owner_id, req.user.id, invite.role],
        );
      }

      await client.query("update workspace_invites set accepted_at=now() where id=$1", [invite.id]);
      await client.query("commit");

      res.cookie(WORKSPACE_COOKIE, invite.owner_id, {
        httpOnly: true,
        sameSite: "lax",
        secure: SECURE_COOKIE,
        maxAge: SESSION_DAYS * 86_400_000,
        path: "/",
      });
      res.json({ workspace: { ownerId: invite.owner_id, role: invite.role } });
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }),
);

app.patch(
  "/api/team/members/:id",
  requireAuth,
  requireOwner,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(TeamRoleInput, req.body);
    const { rows } = await pool.query(
      `update workspace_members set role=$3, updated_at=now()
       where owner_id=$1 and member_id=$2
       returning member_id as id, role`,
      [workspaceId(req), req.params.id, input.role],
    );
    if (!rows[0]) throw error(404, "Team member not found.");
    res.json({ member: rows[0] });
  }),
);

app.delete(
  "/api/team/members/:id",
  requireAuth,
  requireOwner,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rowCount } = await pool.query(
      "delete from workspace_members where owner_id=$1 and member_id=$2",
      [workspaceId(req), req.params.id],
    );
    if (!rowCount) throw error(404, "Team member not found.");
    res.json({ ok: true });
  }),
);

app.post(
  "/api/workspace/switch",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const ownerId = String(req.body?.ownerId || "");
    if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw error(400, "Invalid workspace.");

    if (ownerId === req.user.id) {
      res.clearCookie(WORKSPACE_COOKIE, { path: "/" });
      return res.json({ workspace: { ownerId: req.user.id, role: "owner" } });
    }

    const { rows } = await pool.query(
      "select role from workspace_members where owner_id=$1 and member_id=$2",
      [ownerId, req.user.id],
    );
    if (!rows[0]) throw error(403, "You do not have access to that workspace.");

    res.cookie(WORKSPACE_COOKIE, ownerId, {
      httpOnly: true,
      sameSite: "lax",
      secure: SECURE_COOKIE,
      maxAge: SESSION_DAYS * 86_400_000,
      path: "/",
    });
    res.json({ workspace: { ownerId, role: rows[0].role } });
  }),
);

app.post(
  "/api/workspace/leave",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    await pool.query("delete from workspace_members where member_id=$1", [req.user.id]);
    res.clearCookie(WORKSPACE_COOKIE, { path: "/" });
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Clients                                                            */
/* ------------------------------------------------------------------ */

app.get(
  "/api/clients",
  requireAuth,
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      "select id, name, email, address from clients where user_id = $1 order by created_at asc",
      [workspaceId(req)],
    );
    res.json({ clients: rows });
  }),
);

app.post(
  "/api/clients",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(ClientInput, req.body);
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      `insert into clients (id, user_id, name, email, address)
       values ($1,$2,$3,$4,$5)
       returning id, name, email, address`,
      [id, workspaceId(req), input.name, input.email, input.address],
    );
    res.status(201).json({ client: rows[0] });
  }),
);

app.put(
  "/api/clients/:id",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(ClientInput, req.body);
    const { rows } = await pool.query(
      `update clients set name=$3, email=$4, address=$5, updated_at=now()
       where id=$1 and user_id=$2
       returning id, name, email, address`,
      [req.params.id, workspaceId(req), input.name, input.email, input.address],
    );
    if (!rows[0]) throw error(404, "Client not found.");
    res.json({ client: rows[0] });
  }),
);

app.delete(
  "/api/clients/:id",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const ownerId = workspaceId(req);
    const client = await pool.connect();
    try {
      await client.query("begin");
      const { rowCount } = await client.query("delete from clients where id=$1 and user_id=$2", [
        req.params.id,
        ownerId,
      ]);
      if (!rowCount) {
        await client.query("rollback");
        throw error(404, "Client not found.");
      }
      await client.query(
        "update invoices set client_id=null, updated_at=now() where user_id=$1 and client_id=$2",
        [ownerId, req.params.id],
      );
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Invoices                                                           */
/* ------------------------------------------------------------------ */

async function invoiceRow(userId, input) {
  if (input.clientId) {
    const { rowCount } = await pool.query("select 1 from clients where id=$1 and user_id=$2", [
      input.clientId,
      userId,
    ]);
    if (!rowCount) throw error(400, "Select a client from your client list.");
  }
  const totals = summarizeInvoice(input);
  return {
    client_id: input.clientId || null,
    number: input.number,
    status: input.status,
    issue_date: input.issueDate,
    due_date: input.dueDate,
    currency: input.currency,
    total_cents: Math.round(totals.total * 100),
    balance_cents: Math.round(totals.balance * 100),
    data: input,
  };
}

app.get(
  "/api/invoices",
  requireAuth,
  asyncRoute(async (req, res) => {
    const { rows } = await pool.query(
      `select i.data, i.last_reminded_at, i.reminder_count,
              r.frequency, r.next_run_date, r.active,
              ev.type as last_reminder_event
       from invoices i
       left join recurring_invoices r
         on r.user_id = i.user_id and r.source_invoice_id = i.id
       left join lateral (
         select r.last_event as type
         from invoice_reminders r
         where r.user_id = i.user_id and r.invoice_id = i.id and r.last_event is not null
         order by r.sent_at desc
         limit 1
       ) ev on true
       where i.user_id = $1
       order by i.created_at desc`,
      [workspaceId(req)],
    );
    res.json({
      invoices: rows.map((row) => ({
        ...row.data,
        lastRemindedAt: row.last_reminded_at,
        reminderCount: row.reminder_count,
        reminderStatus: row.last_reminder_event ?? null,
        recurrence: recurrenceFromRow(row),
      })),
    });
  }),
);

app.post(
  "/api/invoices",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(InvoiceInput, req.body);
    const ownerId = workspaceId(req);
    const row = await invoiceRow(ownerId, input);
    try {
      await pool.query(
        `insert into invoices
          (id, user_id, client_id, number, status, issue_date, due_date, currency,
           total_cents, balance_cents, data)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          input.id,
          ownerId,
          row.client_id,
          row.number,
          row.status,
          row.issue_date,
          row.due_date,
          row.currency,
          row.total_cents,
          row.balance_cents,
          JSON.stringify(row.data),
        ],
      );
    } catch (e) {
      if (uniqueViolation(e)) throw invoiceConflict(e);
      throw e;
    }
    res.status(201).json({ invoice: row.data });
  }),
);

app.put(
  "/api/invoices/:id",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(InvoiceInput, req.body);
    if (input.id !== req.params.id) throw error(400, "Invoice id mismatch.");
    const ownerId = workspaceId(req);
    const row = await invoiceRow(ownerId, input);
    let result;
    try {
      result = await pool.query(
        `update invoices set
           client_id=$3, number=$4, status=$5, issue_date=$6, due_date=$7,
           currency=$8, total_cents=$9, balance_cents=$10, data=$11, updated_at=now()
         where id=$1 and user_id=$2`,
        [
          req.params.id,
          ownerId,
          row.client_id,
          row.number,
          row.status,
          row.issue_date,
          row.due_date,
          row.currency,
          row.total_cents,
          row.balance_cents,
          JSON.stringify(row.data),
        ],
      );
    } catch (e) {
      if (uniqueViolation(e)) throw invoiceConflict(e);
      throw e;
    }
    if (!result.rowCount) throw error(404, "Invoice not found.");
    res.json({ invoice: row.data });
  }),
);

app.delete(
  "/api/invoices/:id",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const ownerId = workspaceId(req);
    await pool.query(
      "delete from recurring_invoices where user_id=$1 and source_invoice_id=$2",
      [ownerId, req.params.id],
    );
    const { rowCount } = await pool.query("delete from invoices where id=$1 and user_id=$2", [
      req.params.id,
      ownerId,
    ]);
    if (!rowCount) throw error(404, "Invoice not found.");
    res.json({ ok: true });
  }),
);

app.post(
  "/api/invoices/:id/recurrence",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(RecurrenceInput, req.body);
    if (input.startDate < isoDate(new Date())) {
      throw error(400, "Choose today or a future date.");
    }
    const ownerId = workspaceId(req);
    const invoice = await pool.query("select 1 from invoices where id=$1 and user_id=$2", [
      req.params.id,
      ownerId,
    ]);
    if (!invoice.rowCount) throw error(404, "Invoice not found.");

    const { rows } = await pool.query(
      `insert into recurring_invoices
         (id, user_id, source_invoice_id, frequency, next_run_date, active, updated_at)
       values ($1,$2,$3,$4,$5,true,now())
       on conflict (user_id, source_invoice_id) do update set
         frequency = excluded.frequency,
         next_run_date = excluded.next_run_date,
         active = true,
         updated_at = now()
       returning frequency, next_run_date, active`,
      [crypto.randomUUID(), ownerId, req.params.id, input.frequency, input.startDate],
    );
    res.json({ recurrence: recurrenceFromRow(rows[0]) });
  }),
);

app.delete(
  "/api/invoices/:id/recurrence",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    await pool.query(
      "delete from recurring_invoices where user_id=$1 and source_invoice_id=$2",
      [workspaceId(req), req.params.id],
    );
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Public invoice portal                                              */
/* ------------------------------------------------------------------ */

app.post(
  "/api/invoices/:id/share",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const ownerId = workspaceId(req);
    const { rows } = await pool.query(
      "select public_token from invoices where id=$1 and user_id=$2 limit 1",
      [req.params.id, ownerId],
    );
    if (!rows[0]) throw error(404, "Invoice not found.");

    let token = rows[0].public_token;
    if (!token) {
      token = randomToken();
      await pool.query(
        `update invoices
         set public_token=$3, public_share_created_at=now(), updated_at=now()
         where id=$1 and user_id=$2`,
        [req.params.id, ownerId, token],
      );
    }

    res.json({ token, url: `${APP_URL}/i/${token}` });
  }),
);

app.delete(
  "/api/invoices/:id/share",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rowCount } = await pool.query(
      `update invoices
       set public_token=null, public_share_created_at=null, updated_at=now()
       where id=$1 and user_id=$2`,
      [req.params.id, workspaceId(req)],
    );
    if (!rowCount) throw error(404, "Invoice not found.");
    res.json({ ok: true });
  }),
);

app.get(
  "/api/public/invoices/:token",
  publicInvoiceLimiter,
  asyncRoute(async (req, res) => {
    const token = String(req.params.token || "");
    if (!/^[A-Za-z0-9_-]{20,120}$/.test(token)) {
      throw error(404, "Invoice not found.");
    }

    const { rows } = await pool.query(
      `select i.data, i.user_id, i.public_share_created_at, p.data as profile
       from invoices i
       left join profiles p on p.user_id = i.user_id
       where i.public_token = $1
       limit 1`,
      [token],
    );
    if (!rows[0]) throw error(404, "Invoice not found.");

    const invoice = rows[0].data;
    let client = null;
    if (invoice?.clientId) {
      const clientResult = await pool.query(
        "select id, name, email, address from clients where id=$1 and user_id=$2 limit 1",
        [invoice.clientId, rows[0].user_id],
      );
      client = clientResult.rows[0] ?? null;
    }

    res.json({
      invoice,
      profile: rows[0].profile ? { ...rows[0].profile, id: "" } : null,
      client,
      sharedAt: rows[0].public_share_created_at,
    });
  }),
);

app.post(
  "/api/invoices/:id/remind",
  requireAuth,
  requireEditor,
  reminderLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const ownerId = workspaceId(req);
    const { rows } = await pool.query(
      `select i.id, i.data, i.public_token, i.reminder_count,
              c.email as client_email, c.name as client_name,
              p.data as profile
       from invoices i
       left join clients c on c.id = i.client_id and c.user_id = i.user_id
       left join profiles p on p.user_id = i.user_id
       where i.id = $1 and i.user_id = $2
       limit 1`,
      [req.params.id, ownerId],
    );
    if (!rows[0]) throw error(404, "Invoice not found.");
    const row = rows[0];
    if (!row.client_email) throw error(400, "Add an email address to this client first.");

    let token = row.public_token;
    if (!token) {
      token = randomToken();
      await pool.query(
        `update invoices
         set public_token=$3, public_share_created_at=now(), updated_at=now()
         where id=$1 and user_id=$2`,
        [req.params.id, ownerId, token],
      );
    }

    const delivery = await sendInvoiceReminderEmail(row.client_email, row.client_name, {
      invoice: row.data,
      number: row.data?.number || "invoice",
      dueDate: row.data?.dueDate || "",
      currency: row.data?.currency || "USD",
      businessName: row.profile?.name || "Clarity",
      url: `${APP_URL}/i/${token}`,
      offsetDays: 0,
    });
    if (delivery.skipped) {
      throw error(503, "Email is not configured on this deployment.");
    }
    if (delivery.delivered === false) {
      throw error(502, "The email provider did not accept the reminder. Try again.");
    }

    await pool
      .query(
        `insert into invoice_reminders
           (id, user_id, invoice_id, kind, offset_days, resend_id, status, last_event, last_event_at)
         values ($1,$2,$3,'manual',null,$4,'sent','sent',now())`,
        [crypto.randomUUID(), ownerId, req.params.id, delivery.id || null],
      )
      .catch((err) => console.error("[reminder record failed]", err?.message || err));

    const updated = await pool.query(
      `update invoices
       set last_reminded_at=now(), reminder_count=reminder_count + 1, updated_at=now()
       where id=$1 and user_id=$2
       returning last_reminded_at, reminder_count`,
      [req.params.id, ownerId],
    );

    res.json({
      ok: true,
      sentTo: row.client_email,
      remindedAt: updated.rows[0].last_reminded_at,
      reminderCount: updated.rows[0].reminder_count,
      reminderStatus: "email.sent",
      resendId: delivery.id || null,
    });
  }),
);

app.post(
  "/api/invoices/:id/reminder-status",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rows } = await pool.query(
      `select id, resend_id, last_event
       from invoice_reminders
       where user_id = $1 and invoice_id = $2 and resend_id is not null
       order by sent_at desc
       limit 1`,
      [workspaceId(req), req.params.id],
    );
    if (!rows[0]) return res.json({ status: null });

    const result = await syncReminderStatus(rows[0]);
    if (result.skipped) return res.json({ status: rows[0].last_event || null });
    if (!result.ok) throw error(502, "Could not reach the email provider. Try again.");
    res.json({ status: result.status });
  }),
);

app.patch(
  "/api/invoices/:id/auto-remind",
  requireAuth,
  requireEditor,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") throw error(400, "enabled must be true or false.");
    const { rows } = await pool.query(
      `update invoices
       set data = jsonb_set(data, '{autoRemind}', to_jsonb($3::boolean)), updated_at=now()
       where id=$1 and user_id=$2
       returning data`,
      [req.params.id, workspaceId(req), enabled],
    );
    if (!rows[0]) throw error(404, "Invoice not found.");
    res.json({ autoRemind: enabled });
  }),
);

app.get(
  "/api/invoices/:id/reminders",
  requireAuth,
  asyncRoute(async (req, res) => {
    const ownerId = workspaceId(req);
    const invoice = await pool.query("select 1 from invoices where id=$1 and user_id=$2", [
      req.params.id,
      ownerId,
    ]);
    if (!invoice.rowCount) throw error(404, "Invoice not found.");

    const [reminders, events] = await Promise.all([
      pool.query(
        `select id, kind, offset_days, sent_at, status, last_event, last_event_at, resend_id
         from invoice_reminders
         where user_id=$1 and invoice_id=$2
         order by sent_at desc
         limit 100`,
        [ownerId, req.params.id],
      ),
      pool.query(
        `select id, resend_id, type, created_at
         from email_events
         where user_id=$1 and invoice_id=$2
         order by created_at asc
         limit 500`,
        [ownerId, req.params.id],
      ),
    ]);

    const byResend = new Map();
    for (const event of events.rows) {
      if (!event.resend_id) continue;
      const list = byResend.get(event.resend_id) || [];
      list.push({ id: event.id, type: event.type, createdAt: event.created_at });
      byResend.set(event.resend_id, list);
    }

    res.json({
      reminders: reminders.rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        offsetDays: row.offset_days,
        sentAt: row.sent_at,
        status: row.status,
        lastEvent: row.last_event,
        lastEventAt: row.last_event_at,
        resendId: row.resend_id,
        events: row.resend_id ? byResend.get(row.resend_id) || [] : [],
      })),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Health, static host, errors                                        */
/* ------------------------------------------------------------------ */

app.get(
  "/api/cron/recurring",
  asyncRoute(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret && req.get("authorization") !== `Bearer ${secret}`) {
      throw error(401, "Unauthorized.");
    }

    const today = isoDate(new Date());
    const due = await pool.query(
      `select id from recurring_invoices
       where active = true and next_run_date <= $1
       order by next_run_date asc
       limit 25`,
      [today],
    );

    const generated = [];
    for (const dueRow of due.rows) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const locked = await client.query(
          "select * from recurring_invoices where id=$1 for update",
          [dueRow.id],
        );
        const schedule = locked.rows[0];
        if (!schedule || !schedule.active) {
          await client.query("rollback");
          continue;
        }

        const source = await client.query(
          `select i.data, i.client_id, p.data as profile
           from invoices i
           left join profiles p on p.user_id = i.user_id
           where i.id = $1 and i.user_id = $2`,
          [schedule.source_invoice_id, schedule.user_id],
        );
        if (!source.rows[0]) {
          await client.query(
            "update recurring_invoices set active=false, updated_at=now() where id=$1",
            [schedule.id],
          );
          await client.query("commit");
          continue;
        }

        const sourceInvoice = source.rows[0].data;
        const profile = source.rows[0].profile || {};
        const gap = dayGap(sourceInvoice.issueDate, sourceInvoice.dueDate);
        let runDate = isoDate(schedule.next_run_date);
        let created = 0;

        while (runDate <= today && created < 12) {
          const newId = crypto.randomUUID();
          const number = await nextInvoiceNumber(
            client,
            schedule.user_id,
            profile.invoiceFormat,
            runDate,
          );
          const nextData = {
            ...sourceInvoice,
            id: newId,
            number,
            issueDate: runDate,
            dueDate: addDaysToDate(runDate, gap),
            status: "draft",
            amountPaid: 0,
          };
          const totals = summarizeInvoice(nextData);
          await client.query(
            `insert into invoices
               (id, user_id, client_id, number, status, issue_date, due_date,
                currency, total_cents, balance_cents, data)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
              newId,
              schedule.user_id,
              source.rows[0].client_id,
              number,
              "draft",
              runDate,
              nextData.dueDate,
              nextData.currency || "USD",
              Math.round(totals.total * 100),
              Math.round(totals.balance * 100),
              JSON.stringify(nextData),
            ],
          );
          generated.push({
            id: newId,
            number,
            sourceId: schedule.source_invoice_id,
            issueDate: runDate,
          });
          runDate = addFrequency(runDate, schedule.frequency);
          created += 1;
        }

        if (created > 0) {
          await client.query(
            `update recurring_invoices
             set next_run_date=$2, last_run_at=now(), last_generated_invoice_id=$3, updated_at=now()
             where id=$1`,
            [schedule.id, runDate, generated[generated.length - 1].id],
          );
        }
        await client.query("commit");
      } catch (recurringError) {
        await client.query("rollback").catch(() => {});
        console.error("Recurring invoice failed", recurringError);
      } finally {
        client.release();
      }
    }

    res.json({
      ok: true,
      service: "clarity-invoice",
      generated,
      count: generated.length,
      at: new Date().toISOString(),
    });
  }),
);

app.get(
  "/api/cron/reminders",
  asyncRoute(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret && req.get("authorization") !== `Bearer ${secret}`) {
      throw error(401, "Unauthorized.");
    }

    const today = isoDate(new Date());
    const owners = await pool.query(
      "select user_id, data from profiles where data->>'autoReminders' = 'true'",
    );

    let sent = 0;
    let failed = 0;
    let skipped = 0;
    const reminders = [];

    for (const owner of owners.rows) {
      if (sent >= 100) break;
      const settings = owner.data || {};
      const rawOffsets = Array.isArray(settings.reminderOffsets)
        ? settings.reminderOffsets
        : [0, 7];
      const offsets = [
        ...new Set(
          rawOffsets
            .map(Number)
            .filter((value) => Number.isInteger(value) && value >= -30 && value <= 60),
        ),
      ].slice(0, 6);
      if (!offsets.length) continue;

      for (const offset of offsets) {
        if (sent >= 100) break;
        const due = await pool.query(
          `select i.id, i.data, i.public_token,
                  c.email as client_email, c.name as client_name,
                  p.data as profile
           from invoices i
           left join clients c on c.id = i.client_id and c.user_id = i.user_id
           left join profiles p on p.user_id = i.user_id
           where i.user_id = $1
             and i.status in ('sent', 'partial', 'overdue')
             and i.balance_cents > 0
             and coalesce(c.email, '') <> ''
             and i.data->>'autoRemind' is distinct from 'false'
             and i.due_date + $2::int = $3::date
             and not exists (
               select 1 from invoice_reminders r
               where r.user_id = i.user_id
                 and r.invoice_id = i.id
                 and r.kind = 'auto'
                 and r.offset_days = $2
             )
             and (i.last_reminded_at is null or i.last_reminded_at::date < $3::date)
           order by i.due_date asc
           limit 25`,
          [owner.user_id, offset, today],
        );

        for (const row of due.rows) {
          if (sent >= 100) break;
          try {
            let token = row.public_token;
            if (!token) {
              token = randomToken();
              await pool.query(
                `update invoices
                 set public_token=$3, public_share_created_at=now(), updated_at=now()
                 where id=$1 and user_id=$2`,
                [row.id, owner.user_id, token],
              );
            }

            const delivery = await sendInvoiceReminderEmail(
              row.client_email,
              row.client_name,
              {
                invoice: row.data,
                number: row.data?.number || "invoice",
                dueDate: row.data?.dueDate || "",
                currency: row.data?.currency || "USD",
                businessName: row.profile?.name || "Clarity",
                url: `${APP_URL}/i/${token}`,
                offsetDays: offset,
              },
            );

            if (delivery.skipped) {
              skipped += 1;
              continue;
            }
            if (delivery.delivered === false) {
              failed += 1;
              console.error("[auto reminder failed]", row.id, offset);
              continue;
            }

            await pool.query(
              `insert into invoice_reminders
                 (id, user_id, invoice_id, kind, offset_days, resend_id, status, last_event, last_event_at)
               values ($1,$2,$3,'auto',$4,$5,'sent','sent',now())
               on conflict do nothing`,
              [crypto.randomUUID(), owner.user_id, row.id, offset, delivery.id || null],
            );
            await pool.query(
              `update invoices
               set last_reminded_at=now(), reminder_count=reminder_count + 1, updated_at=now()
               where id=$1 and user_id=$2`,
              [row.id, owner.user_id],
            );
            sent += 1;
            reminders.push({ invoiceId: row.id, offset, sentTo: row.client_email });
          } catch (reminderError) {
            failed += 1;
            console.error("Automatic reminder failed", reminderError);
          }
        }
      }
    }

    res.json({
      ok: true,
      date: today,
      sent,
      failed,
      skipped,
      reminders,
    });
  }),
);

app.get(
  "/api/cron/reminder-status",
  asyncRoute(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret && req.get("authorization") !== `Bearer ${secret}`) {
      throw error(401, "Unauthorized.");
    }
    const apiKey = process.env.RESEND_READ_API_KEY;
    if (!apiKey) {
      return res.json({ ok: true, skipped: true, checked: 0, updated: 0, failed: 0 });
    }

    const due = await pool.query(
      `select id, resend_id, last_event
       from invoice_reminders
       where resend_id is not null
         and sent_at > now() - interval '14 days'
         and (
           (last_event is null and (checked_at is null or checked_at < now() - interval '1 hour'))
           or last_event in ('sent', 'delivery_delayed')
           or (last_event = 'delivered' and (checked_at is null or checked_at < now() - interval '6 hours'))
         )
       order by sent_at desc
       limit 40`,
    );

    let updated = 0;
    let failed = 0;
    for (const reminder of due.rows) {
      const result = await syncReminderStatus(reminder);
      if (result.skipped) {
        return res.json({ ok: true, skipped: true, checked: 0, updated: 0, failed: 0 });
      }
      if (result.ok) {
        updated += 1;
      } else {
        failed += 1;
        if (result.error) {
          console.error("[reminder status failed]", reminder.id, result.error);
        }
      }
    }

    res.json({ ok: true, checked: due.rows.length, updated, failed });
  }),
);

app.post(
  "/api/webhooks/resend",
  asyncRoute(async (req, res) => {
    const secret = process.env.RESEND_WEBHOOK_SECRET;
    if (!secret) throw error(503, "Webhook signing secret is not configured.");

    const valid = verifySvixSignature({
      secret,
      id: req.get("svix-id"),
      timestamp: req.get("svix-timestamp"),
      signature: req.get("svix-signature"),
      payload: req.rawBody,
    });
    if (!valid) throw error(401, "Invalid webhook signature.");

    const event = req.body || {};
    const type = String(event.type || "").slice(0, 80);
    const resendId = event?.data?.email_id || null;
    const eventId = req.get("svix-id") || crypto.randomUUID();
    if (!resendId) return res.json({ ok: true, ignored: true });

    const { rows } = await pool.query(
      `select user_id, invoice_id
       from invoice_reminders
       where resend_id = $1
       order by sent_at desc
       limit 1`,
      [resendId],
    );
    if (!rows[0]) return res.json({ ok: true, ignored: true });
    const { user_id: userId, invoice_id: invoiceId } = rows[0];

    const eventTime = event.created_at ? new Date(event.created_at) : new Date();
    const payload = { ...event };
    delete payload.html;
    delete payload.text;
    if (payload.data && typeof payload.data === "object") {
      payload.data = { ...payload.data };
      delete payload.data.html;
      delete payload.data.text;
    }
    await pool.query(
      `insert into email_events
         (id, user_id, invoice_id, resend_id, type, payload, created_at)
       values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (id) do nothing`,
      [
        eventId,
        userId,
        invoiceId,
        resendId,
        type,
        JSON.stringify(payload),
        Number.isNaN(eventTime.getTime()) ? new Date() : eventTime,
      ],
    );

    await pool
      .query(
        `update invoice_reminders
         set last_event=$2, last_event_at=$3, checked_at=now()
         where resend_id=$1`,
        [
          resendId,
          type.replace(/^email\./, "") || "sent",
          Number.isNaN(eventTime.getTime()) ? new Date() : eventTime,
        ],
      )
      .catch((err) => console.error("[webhook reminder update failed]", err?.message || err));

    res.json({ ok: true });
  }),
);

app.get(
  "/api/cron/heartbeat",
  asyncRoute(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret && req.get("authorization") !== `Bearer ${secret}`) {
      throw error(401, "Unauthorized.");
    }
    try {
      await pool.query("select 1");
      res.json({ ok: true, service: "clarity-invoice", at: new Date().toISOString() });
    } catch (healthError) {
      console.error(healthError);
      await sendOpsAlertEmail(
        "Database health check failed",
        `The scheduled heartbeat could not reach Postgres at ${new Date().toISOString()}.\n\n${healthError?.message || healthError}`,
      );
      res.status(503).json({ ok: false, service: "clarity-invoice" });
    }
  }),
);

app.get(
  "/api/health",
  asyncRoute(async (_req, res) => {
    await pool.query("select 1");
    res.json({
      ok: true,
      service: "clarity-invoice",
      database: "up",
      version: (process.env.VERCEL_GIT_COMMIT_SHA || "dev").slice(0, 7),
      time: new Date().toISOString(),
    });
  }),
);

app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

const dist = path.join(ROOT, "dist");
if (fs.existsSync(dist)) {
  app.use(
    express.static(dist, {
      index: false,
      maxAge: IS_PROD ? "1y" : 0,
      immutable: IS_PROD,
      setHeaders(res, filePath) {
        if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-store");
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(path.join(dist, "index.html"));
  });
}

app.use((err, _req, res, _next) => {
  if (err instanceof z.ZodError) {
    return res.status(400).json({ error: err.issues[0]?.message || "Invalid request." });
  }
  const status = Number(err.status) || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? "Something went wrong." : err.message });
});

/* ------------------------------------------------------------------ */
/* Serverless entry                                                   */
/* ------------------------------------------------------------------ */

export default app;
export { pool };

