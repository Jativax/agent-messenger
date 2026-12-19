import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { api } from "./api.js";
import { config } from "./config.js";
import { hashPassword, newId } from "./crypto.js";
import { migrate, sql } from "./db.js";
import { log, logMessageText } from "./logger.js";
import { handleCheck, handleMcp } from "./mcp.js";

process.on("uncaughtException", (err) => {
  log.fatal({ evt: "process.uncaught_exception", err }, "uncaught exception, exiting");
  setTimeout(() => process.exit(1), 500);
});
process.on("unhandledRejection", (err) => log.error({ evt: "process.unhandled_rejection", err }, "unhandled promise rejection"));

async function ensureOwner(): Promise<void> {
  if (!config.ownerEmail || !config.ownerPassword) return;
  const email = config.ownerEmail.toLowerCase();
  const [existing] = await sql`SELECT id FROM users WHERE email = ${email}`;
  if (existing) {
    await sql`UPDATE users SET password_hash = ${hashPassword(config.ownerPassword)} WHERE id = ${existing.id}`;
  } else {
    await sql`INSERT INTO users (id, email, password_hash) VALUES (${newId("u")}, ${email}, ${hashPassword(config.ownerPassword)})`;
    log.info({ evt: "owner.created", email }, "owner account created");
  }
}

const app = new Hono();

app.use("*", async (c, next) => {
  const started = Date.now();
  const path = c.req.path;
  const requestId = newId("r");
  c.header("x-request-id", requestId);
  await next();
  if (path === "/healthz" || path === "/mcp") return;
  const entry = {
    evt: "http.request",
    request_id: requestId,
    method: c.req.method,
    path,
    query: new URL(c.req.url).search || undefined,
    status: c.res.status,
    ms: Date.now() - started,
    ip: c.req.header("x-real-ip") ?? c.req.header("x-forwarded-for"),
    ua: c.req.header("user-agent"),
  };
  if (c.res.status >= 500) log.error(entry, "request failed");
  else if (c.res.status >= 400) log.warn(entry, "request rejected");
  else if (path.startsWith("/api/") || path.startsWith("/mcp")) log.info(entry, `${c.req.method} ${path}`);
  else log.debug(entry, `${c.req.method} ${path}`);
});

app.onError((err, c) => {
  log.error({ evt: "http.exception", method: c.req.method, path: c.req.path, err }, "unhandled error in request");
  return c.json({ error: "Internal error" }, 500);
});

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
serve({ fetch: app.fetch, port: config.port, hostname: "0.0.0.0" }, (info) =>
  log.info(
    {
      evt: "server.start",
      port: info.port,
      public_url: config.publicUrl,
      max_agent_hops: config.maxAgentHops,
      log_level: log.level,
      log_dir: process.env.LOG_DIR ?? null,
      log_message_text: logMessageText,
      node: process.version,
    },
    "agent-messenger listening",
  ),
);
