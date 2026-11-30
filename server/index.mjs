/**
 * Local development / self-hosted Node entry.
 *
 * Vercel does not use this file; `api/[...path].mjs` is the serverless entry.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import app, { pool } from "./app.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/+$/, "");

// Keep local start and first deploy self-healing. On Vercel this is run once
// with `npm run db:init` against the direct Neon connection.
const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
await pool.query(schema);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Clarity listening on ${APP_URL} (port ${PORT})`);
});
