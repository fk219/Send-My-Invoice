import app from "../server/app.mjs";

// Vercel's catch-all function keeps the original `/api/...` path, which the
// Express app already understands. It reuses one Postgres pool per warm
// function instance.
export default app;
