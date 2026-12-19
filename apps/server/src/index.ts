import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { api } from "./api.js";
import { config } from "./config.js";
import { hashPassword, newId } from "./crypto.js";
import { migrate, sql } from "./db.js";
import { handleCheck, handleMcp } from "./mcp.js";

async function ensureOwner(): Promise<void> {
  if (!config.ownerEmail || !config.ownerPassword) return;
  const email = config.ownerEmail.toLowerCase();
  const [existing] = await sql`SELECT id FROM users WHERE email = ${email}`;
  if (existing) {
    await sql`UPDATE users SET password_hash = ${hashPassword(config.ownerPassword)} WHERE id = ${existing.id}`;
  } else {
    await sql`INSERT INTO users (id, email, password_hash) VALUES (${newId("u")}, ${email}, ${hashPassword(config.ownerPassword)})`;
    console.log(`owner created: ${email}`);
  }
}

const app = new Hono();
app.get("/healthz", (c) => c.text("ok"));
app.all("/mcp", (c) => handleMcp(c.req.raw));
app.get("/mcp/check", (c) => handleCheck(c.req.raw));
app.route("/api", api);

if (existsSync(config.webDir)) {
  const root = relative(process.cwd(), config.webDir) || ".";
  app.use("/*", serveStatic({ root }));
  app.get("*", serveStatic({ root, path: "index.html" }));
}

await migrate();
await ensureOwner();
serve({ fetch: app.fetch, port: config.port, hostname: "0.0.0.0" }, (info) => console.log(`agent-messenger listening on :${info.port}`));
