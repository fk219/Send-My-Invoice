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
import { Pool } from "pg";
import { z } from "zod";
import { attachDatabasePool } from "@vercel/functions";
import { sendInvoiceReminderEmail, sendOpsAlertEmail, sendPasswordResetEmail, sendVerificationEmail } from "./email.mjs";
import { dbRateLimit } from "./rate-limit.mjs";
import { summarizeInvoice } from "./invoice-total.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 8787);
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/+$/, "");
const COOKIE = "clarity_session";
const SESSION_DAYS = 30;
const IS_PROD = process.env.NODE_ENV === "production";
const SECURE_COOKIE = APP_URL.startsWith("https://");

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
app.use(express.json({ limit: "6mb" }));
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
    `select u.id, u.email, u.name, u.email_verified_at, s.id as session_id
     from sessions s
     join users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now()
     limit 1`,
    [hashToken(raw)],
  );
  return rows[0] ?? null;
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    emailVerified: Boolean(user.email_verified_at),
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
    const [profile, clients, invoices] = await Promise.all([
      pool.query("select data from profiles where user_id = $1", [req.user.id]),
      pool.query(
        "select id, name, email, address from clients where user_id = $1 order by created_at asc",
        [req.user.id],
      ),
      pool.query(
        "select data, last_reminded_at, reminder_count from invoices where user_id = $1 order by created_at desc",
        [req.user.id],
      ),
    ]);
    res.json({
      user: { id: req.user.id, email: req.user.email, name: req.user.name },
      profile: profile.rows[0]?.data ?? defaultProfile(req.user),
      clients: clients.rows,
      invoices: invoices.rows.map((row) => ({
        ...row.data,
        lastRemindedAt: row.last_reminded_at,
        reminderCount: row.reminder_count,
      })),
    });
  }),
);

app.put(
  "/api/profile",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const data = parse(ProfileInput, req.body);
    const next = { ...data, id: req.user.id };
    await pool.query(
      `insert into profiles (user_id, data, updated_at) values ($1,$2,now())
       on conflict (user_id) do update set data = excluded.data, updated_at = now()`,
      [req.user.id, JSON.stringify(next)],
    );
    res.json({ profile: next });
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
      [req.user.id],
    );
    res.json({ clients: rows });
  }),
);

app.post(
  "/api/clients",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(ClientInput, req.body);
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      `insert into clients (id, user_id, name, email, address)
       values ($1,$2,$3,$4,$5)
       returning id, name, email, address`,
      [id, req.user.id, input.name, input.email, input.address],
    );
    res.status(201).json({ client: rows[0] });
  }),
);

app.put(
  "/api/clients/:id",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(ClientInput, req.body);
    const { rows } = await pool.query(
      `update clients set name=$3, email=$4, address=$5, updated_at=now()
       where id=$1 and user_id=$2
       returning id, name, email, address`,
      [req.params.id, req.user.id, input.name, input.email, input.address],
    );
    if (!rows[0]) throw error(404, "Client not found.");
    res.json({ client: rows[0] });
  }),
);

app.delete(
  "/api/clients/:id",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const client = await pool.connect();
    try {
      await client.query("begin");
      const { rowCount } = await client.query("delete from clients where id=$1 and user_id=$2", [
        req.params.id,
        req.user.id,
      ]);
      if (!rowCount) {
        await client.query("rollback");
        throw error(404, "Client not found.");
      }
      await client.query(
        "update invoices set client_id=null, updated_at=now() where user_id=$1 and client_id=$2",
        [req.user.id, req.params.id],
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
      "select data, last_reminded_at, reminder_count from invoices where user_id = $1 order by created_at desc",
      [req.user.id],
    );
    res.json({
      invoices: rows.map((row) => ({
        ...row.data,
        lastRemindedAt: row.last_reminded_at,
        reminderCount: row.reminder_count,
      })),
    });
  }),
);

app.post(
  "/api/invoices",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(InvoiceInput, req.body);
    const row = await invoiceRow(req.user.id, input);
    try {
      await pool.query(
        `insert into invoices
          (id, user_id, client_id, number, status, issue_date, due_date, currency,
           total_cents, balance_cents, data)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          input.id,
          req.user.id,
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
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const input = parse(InvoiceInput, req.body);
    if (input.id !== req.params.id) throw error(400, "Invoice id mismatch.");
    const row = await invoiceRow(req.user.id, input);
    let result;
    try {
      result = await pool.query(
        `update invoices set
           client_id=$3, number=$4, status=$5, issue_date=$6, due_date=$7,
           currency=$8, total_cents=$9, balance_cents=$10, data=$11, updated_at=now()
         where id=$1 and user_id=$2`,
        [
          req.params.id,
          req.user.id,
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
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rowCount } = await pool.query("delete from invoices where id=$1 and user_id=$2", [
      req.params.id,
      req.user.id,
    ]);
    if (!rowCount) throw error(404, "Invoice not found.");
    res.json({ ok: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Public invoice portal                                              */
/* ------------------------------------------------------------------ */

app.post(
  "/api/invoices/:id/share",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rows } = await pool.query(
      "select public_token from invoices where id=$1 and user_id=$2 limit 1",
      [req.params.id, req.user.id],
    );
    if (!rows[0]) throw error(404, "Invoice not found.");

    let token = rows[0].public_token;
    if (!token) {
      token = randomToken();
      await pool.query(
        `update invoices
         set public_token=$3, public_share_created_at=now(), updated_at=now()
         where id=$1 and user_id=$2`,
        [req.params.id, req.user.id, token],
      );
    }

    res.json({ token, url: `${APP_URL}/i/${token}` });
  }),
);

app.delete(
  "/api/invoices/:id/share",
  requireAuth,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rowCount } = await pool.query(
      `update invoices
       set public_token=null, public_share_created_at=null, updated_at=now()
       where id=$1 and user_id=$2`,
      [req.params.id, req.user.id],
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
  reminderLimiter,
  asyncRoute(async (req, res) => {
    assertSameOrigin(req);
    const { rows } = await pool.query(
      `select i.id, i.data, i.public_token, i.reminder_count,
              c.email as client_email, c.name as client_name,
              p.data as profile
       from invoices i
       left join clients c on c.id = i.client_id and c.user_id = i.user_id
       left join profiles p on p.user_id = i.user_id
       where i.id = $1 and i.user_id = $2
       limit 1`,
      [req.params.id, req.user.id],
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
        [req.params.id, req.user.id, token],
      );
    }

    const delivery = await sendInvoiceReminderEmail(row.client_email, row.client_name, {
      invoice: row.data,
      number: row.data?.number || "invoice",
      dueDate: row.data?.dueDate || "",
      currency: row.data?.currency || "USD",
      businessName: row.profile?.name || "Clarity",
      url: `${APP_URL}/i/${token}`,
    });
    if (delivery.skipped) {
      throw error(503, "Email is not configured on this deployment.");
    }
    if (delivery.delivered === false) {
      throw error(502, "The email provider did not accept the reminder. Try again.");
    }

    const updated = await pool.query(
      `update invoices
       set last_reminded_at=now(), reminder_count=reminder_count + 1, updated_at=now()
       where id=$1 and user_id=$2
       returning last_reminded_at, reminder_count`,
      [req.params.id, req.user.id],
    );

    res.json({
      ok: true,
      sentTo: row.client_email,
      remindedAt: updated.rows[0].last_reminded_at,
      reminderCount: updated.rows[0].reminder_count,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Health, static host, errors                                        */
/* ------------------------------------------------------------------ */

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

