import crypto from "node:crypto";

/**
 * Verify a Svix-signed webhook (Resend uses Svix).
 *
 * The signed content is `<svix-id>.<svix-timestamp>.<raw body>` and the
 * signature header is a space-separated list of `v1,<base64>` values.
 * Timestamps older than the tolerance are rejected so a captured request
 * cannot be replayed later.
 */
export function verifySvixSignature({
  secret,
  id,
  timestamp,
  signature,
  payload,
  toleranceSeconds = 300,
  now = Date.now(),
} = {}) {
  if (!secret || !id || !timestamp || !signature) return false;

  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(Math.floor(now / 1000) - timestampSeconds) > toleranceSeconds) return false;

  const rawSecret = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  const key = Buffer.from(rawSecret, "base64");
  if (!key.length) return false;

  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ""));
  const signed = Buffer.concat([
    Buffer.from(`${id}.${timestamp}.`),
    body,
  ]);
  const expected = crypto.createHmac("sha256", key).update(signed).digest("base64");
  const expectedBuffer = Buffer.from(expected);

  return String(signature)
    .split(" ")
    .some((part) => {
      const [version, value] = part.split(",");
      if (version !== "v1" || !value) return false;
      const candidate = Buffer.from(value);
      return (
        candidate.length === expectedBuffer.length &&
        crypto.timingSafeEqual(candidate, expectedBuffer)
      );
    });
}
