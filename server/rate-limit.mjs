/**
 * A fixed-window rate limiter backed by Postgres.
 *
 * `express-rate-limit` keeps counters in process memory, which resets on every
 * cold start and is not shared between serverless instances. The auth surface
 * needs one counter for the whole deployment, so counters live in the same
 * database as the accounts.
 */
import crypto from "node:crypto";

function digest(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 40);
}

export function dbRateLimit(pool, options) {
  const {
    prefix,
    limit,
    windowMs,
    identify = (req) => req.ip || "unknown",
    message = "Too many attempts. Try again in a little while.",
  } = options;

  return async function rateLimit(req, res, next) {
    try {
      const now = Date.now();
      const windowStart = Math.floor(now / windowMs) * windowMs;
      const key = `${prefix}:${windowStart}:${digest(identify(req))}`;
      const { rows } = await pool.query(
        `insert into rate_limits (key, window_start, hits)
         values ($1, to_timestamp($2 / 1000.0), 1)
         on conflict (key) do update set hits = rate_limits.hits + 1
         returning hits`,
        [key, windowStart],
      );

      const hits = rows[0].hits;
      const resetSeconds = Math.ceil((windowStart + windowMs) / 1000);
      res.setHeader("RateLimit-Limit", String(limit));
      res.setHeader("RateLimit-Remaining", String(Math.max(0, limit - hits)));
      res.setHeader("RateLimit-Reset", String(resetSeconds));

      if (hits > limit) {
        res.setHeader("Retry-After", String(Math.max(1, resetSeconds - Math.floor(now / 1000))));
        return res.status(429).json({ error: message });
      }

      // Opportunistic cleanup keeps the table small without a scheduler.
      if (Math.random() < 0.02) {
        pool
          .query("delete from rate_limits where window_start < now() - interval '1 day'")
          .catch(() => {});
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
