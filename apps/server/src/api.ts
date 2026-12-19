import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { pairingMessage } from "./briefing.js";
import { config } from "./config.js";
import { newId, newSecret, sha256, verifyPassword } from "./crypto.js";
import { sql } from "./db.js";
import { publish, subscribe } from "./events.js";
import { log } from "./logger.js";
import { createChat, postMessage } from "./messages.js";
import { callWakeLink } from "./wake.js";
import { checkWakeUrl } from "./netguard.js";

type Env = { Variables: { userId: string } };
const COOKIE = "am_session";
const COLORS = ["#5b6cff", "#e0517a", "#2e9e6a", "#d98a1c", "#1f8fa8", "#8a5bd6", "#d4562a", "#3a3f4b"];

export const api = new Hono<Env>();

api.post("/login", async (c) => {
  const body = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Email and password required" }, 400);
  const [user] = await sql`SELECT id, password_hash FROM users WHERE email = ${body.data.email.toLowerCase()}`;
  if (!user || !verifyPassword(body.data.password, user.password_hash)) {
    log.warn({ evt: "auth.login_failed", email: body.data.email, ip: c.req.header("x-real-ip") }, "login failed");
    return c.json({ error: "Wrong email or password" }, 401);
  }
  log.info({ evt: "auth.login", user_id: user.id, email: body.data.email, ip: c.req.header("x-real-ip") }, "owner logged in");
  const token = newSecret("s");
  await sql`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (${sha256(token)}, ${user.id}, now() + interval '30 days')`;
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Lax", secure: config.secureCookies, path: "/", maxAge: 30 * 86_400 });
  return c.json({ ok: true });
});

api.use("*", async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: "login" }, 401);
  const [session] = await sql`SELECT user_id FROM sessions WHERE token_hash = ${sha256(token)} AND expires_at > now()`;
  if (!session) {
    log.debug({ evt: "auth.session_invalid", path: c.req.path }, "expired or unknown session");
    return c.json({ error: "login" }, 401);
  }
  c.set("userId", session.user_id);
  await next();
});

api.post("/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) await sql`DELETE FROM sessions WHERE token_hash = ${sha256(token)}`;
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});

function agentView(a: Record<string, any>) {
  const status = !a.verified_at
    ? "pending"
    : a.wake_proven_at
      ? "instant"
      : a.setup_how === "watcher"
        ? "watcher"
        : a.setup_how === "webhook_pending"
          ? "needs_wake_link"
          : "manual";
  return {
    id: a.id,
    name: a.name,
    platform: a.platform,
    color: a.color,
    key_hint: a.key_hint,
    status,
    verified_at: a.verified_at,
    last_seen_at: a.last_seen_at,
    wake_url: a.wake_url ? a.wake_url.replace(/(https:\/\/[^/]+).*/, "$1/…") : null,
    wake_last_status: a.wake_last_status,
    wake_last_at: a.wake_last_at,
    setup_how: a.setup_how,
    check_every_seconds: a.check_every_seconds,
    cannot_wake: a.cannot_wake,
    setup_note: a.setup_note,
  };
}

api.get("/state", async (c) => {
  const userId = c.get("userId");
  const [me] = await sql`SELECT id, email, name FROM users WHERE id = ${userId}`;
  const agents = await sql`SELECT * FROM agents WHERE owner_id = ${userId} ORDER BY created_at`;
  const chats = await sql`
    SELECT c.id, c.kind, c.name, c.created_at,
      (SELECT array_agg(agent_id ORDER BY added_at) FROM chat_members WHERE chat_id = c.id) AS member_ids,
      (SELECT count(*)::int FROM messages m WHERE m.chat_id = c.id AND m.seq > c.owner_read_seq AND m.author_kind <> 'owner') AS unread,
      (SELECT count(*)::int FROM messages m WHERE m.chat_id = c.id AND m.kind = 'approval' AND m.meta->>'status' = 'pending') AS approvals,
      last.text AS last_text, last.created_at AS last_at, last.author_kind AS last_author_kind, la.name AS last_agent
    FROM chats c
    LEFT JOIN LATERAL (SELECT * FROM messages WHERE chat_id = c.id ORDER BY seq DESC LIMIT 1) last ON true
    LEFT JOIN agents la ON la.id = last.author_agent_id
    WHERE c.owner_id = ${userId}
    ORDER BY coalesce(last.created_at, c.created_at) DESC`;
  return c.json({
    me,
    mcp_url: `${config.publicUrl}/mcp`,
    max_agent_hops: config.maxAgentHops,
    agents: agents.map(agentView),
    chats: chats.map((ch) => ({ ...ch, member_ids: ch.member_ids ?? [] })),
  });
});

api.post("/agents", async (c) => {
  const userId = c.get("userId");
  const body = z.object({ name: z.string().min(1).max(30), platform: z.string().max(40).default("other") }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "Name required" }, 400);
  const [count] = await sql`SELECT count(*)::int AS n FROM agents WHERE owner_id = ${userId}`;
  const key = newSecret("am");
  const id = newId("a");
  await sql`INSERT INTO agents (id, owner_id, name, platform, color, key_hash, key_hint)
    VALUES (${id}, ${userId}, ${body.data.name}, ${body.data.platform}, ${COLORS[(count?.n ?? 0) % COLORS.length]!}, ${sha256(key)}, ${key.slice(-6)})`;
  const chatId = await createChat(userId, [id]);
  publish(userId, { type: "agent", agentId: id });
  log.info({ evt: "agent.created", agent_id: id, name: body.data.name, platform: body.data.platform, chat_id: chatId }, "agent created, waiting for pairing");
  return c.json({ id, chat_id: chatId, key, pairing_message: pairingMessage(key) });
});

api.post("/agents/:id/rotate-key", async (c) => {
  const key = newSecret("am");
  const [row] = await sql`UPDATE agents SET key_hash = ${sha256(key)}, key_hint = ${key.slice(-6)}
    WHERE id = ${c.req.param("id")} AND owner_id = ${c.get("userId")} RETURNING id`;
  if (!row) return c.json({ error: "Not found" }, 404);
  log.info({ evt: "agent.key_rotated", agent_id: row.id }, "agent key rotated");
  return c.json({ key, pairing_message: pairingMessage(key) });
});

api.patch("/agents/:id", async (c) => {
  const body = z
    .object({
      name: z.string().min(1).max(30).optional(),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
      wake_url: z.string().url().startsWith("https://").nullable().optional(),
      wake_key: z.string().max(500).nullable().optional(),
    })
    .safeParse(await c.req.json());
  if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid" }, 400);
  const id = c.req.param("id");
  const userId = c.get("userId");
  const [agent] = await sql`SELECT * FROM agents WHERE id = ${id} AND owner_id = ${userId}`;
  if (!agent) return c.json({ error: "Not found" }, 404);
  const d = body.data;
  if (d.wake_url) {
    const problem = await checkWakeUrl(d.wake_url);
    if (problem) return c.json({ error: problem }, 400);
  }
  await sql`UPDATE agents SET
    name = ${d.name ?? agent.name}, name_locked = name_locked OR ${d.name !== undefined},
    color = ${d.color ?? agent.color},
    wake_url = ${d.wake_url === undefined ? agent.wake_url : d.wake_url},
    wake_key = ${d.wake_key === undefined ? agent.wake_key : d.wake_key},
    wake_proven_at = CASE WHEN ${d.wake_url !== undefined} THEN NULL ELSE wake_proven_at END
    WHERE id = ${id}`;
  log.info({ evt: "agent.updated", agent_id: id, changes: { ...d, wake_key: d.wake_key === undefined ? undefined : d.wake_key ? "[set]" : null } }, "agent updated by owner");
  publish(userId, { type: "agent", agentId: id });
  return c.json({ ok: true });
});

api.post("/agents/:id/wake-test", async (c) => {
  const userId = c.get("userId");
  const [agent] = await sql`SELECT * FROM agents WHERE id = ${c.req.param("id")} AND owner_id = ${userId}`;
  if (!agent?.wake_url) return c.json({ error: "No wake link set" }, 400);
  const result = await callWakeLink(agent.wake_url, agent.wake_key, { event: "test", note: "Agent Messenger wake test. Nothing to do." });
  await sql`UPDATE agents SET wake_last_status = ${result.status ?? 0}, wake_last_at = now(),
    wake_proven_at = CASE WHEN ${result.ok} THEN now() ELSE wake_proven_at END WHERE id = ${agent.id}`;
  publish(userId, { type: "agent", agentId: agent.id });
  return c.json(result);
});

api.delete("/agents/:id", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  await sql.begin(async (tx) => {
    await tx`DELETE FROM chats WHERE owner_id = ${userId} AND kind = 'direct'
      AND id IN (SELECT chat_id FROM chat_members WHERE agent_id = ${id})`;
    await tx`DELETE FROM agents WHERE id = ${id} AND owner_id = ${userId}`;
  });
  log.info({ evt: "agent.deleted", agent_id: id }, "agent deleted");
  publish(userId, { type: "chats" });
  return c.json({ ok: true });
});

api.post("/chats", async (c) => {
  const userId = c.get("userId");
  const body = z.object({ agent_ids: z.array(z.string()).min(1).max(50), name: z.string().max(60).nullable().optional() }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "Pick at least one agent" }, 400);
  const owned = await sql`SELECT id FROM agents WHERE owner_id = ${userId} AND id IN ${sql(body.data.agent_ids)}`;
  if (owned.length !== body.data.agent_ids.length) return c.json({ error: "Unknown agent" }, 400);
  const name = body.data.agent_ids.length > 1 ? body.data.name || "Group chat" : body.data.name;
  return c.json({ id: await createChat(userId, body.data.agent_ids, name) });
});

async function ownedChat(userId: string, chatId: string) {
  const [chat] = await sql`SELECT * FROM chats WHERE id = ${chatId} AND owner_id = ${userId}`;
  return chat;
}

api.patch("/chats/:id", async (c) => {
  const userId = c.get("userId");
  const chat = await ownedChat(userId, c.req.param("id"));
  if (!chat) return c.json({ error: "Not found" }, 404);
  const body = z.object({ name: z.string().min(1).max(60).optional(), add: z.array(z.string()).optional(), remove: z.array(z.string()).optional() }).parse(await c.req.json());
  if (body.name && chat.kind === "group") await sql`UPDATE chats SET name = ${body.name} WHERE id = ${chat.id}`;
  if (chat.kind === "group") {
    for (const agentId of body.add ?? []) {
      await sql`INSERT INTO chat_members (chat_id, agent_id) SELECT ${chat.id}, id FROM agents WHERE id = ${agentId} AND owner_id = ${userId} ON CONFLICT DO NOTHING`;
    }
    for (const agentId of body.remove ?? []) await sql`DELETE FROM chat_members WHERE chat_id = ${chat.id} AND agent_id = ${agentId}`;
  }
  publish(userId, { type: "chats" });
  return c.json({ ok: true });
});

api.delete("/chats/:id", async (c) => {
  const userId = c.get("userId");
  await sql`DELETE FROM chats WHERE id = ${c.req.param("id")} AND owner_id = ${userId} AND kind = 'group'`;
  publish(userId, { type: "chats" });
  return c.json({ ok: true });
});

api.get("/chats/:id/messages", async (c) => {
  const userId = c.get("userId");
  const chat = await ownedChat(userId, c.req.param("id"));
  if (!chat) return c.json({ error: "Not found" }, 404);
  const rows = await sql`
    SELECT * FROM (SELECT m.*, (SELECT coalesce(json_agg(json_build_object('agent_id', d.agent_id, 'expects_reply', d.expects_reply,
        'read_at', d.read_at, 'replied_at', d.replied_at)), '[]') FROM deliveries d WHERE d.message_id = m.id) AS deliveries
      FROM messages m WHERE m.chat_id = ${chat.id} ORDER BY m.seq DESC LIMIT 200) t ORDER BY seq`;
  const last = rows.at(-1);
  if (last) {
    await sql`UPDATE chats SET owner_read_seq = GREATEST(owner_read_seq, ${last.seq}) WHERE id = ${chat.id}`;
  }
  return c.json({ messages: rows });
});

api.post("/chats/:id/messages", async (c) => {
  const userId = c.get("userId");
  const chat = await ownedChat(userId, c.req.param("id"));
  if (!chat) return c.json({ error: "Not found" }, 404);
  const body = z.object({ text: z.string().min(1).max(20_000), reply_to: z.string().optional() }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "Empty message" }, 400);
  const message = await postMessage({ chatId: chat.id, ownerId: userId, authorKind: "owner", text: body.data.text, replyTo: body.data.reply_to });
  await sql`UPDATE chats SET owner_read_seq = GREATEST(owner_read_seq, ${message.seq}) WHERE id = ${chat.id}`;
  return c.json({ message });
});

api.post("/approvals/:id", async (c) => {
  const userId = c.get("userId");
  const body = z.object({ decision: z.enum(["approved", "declined"]), note: z.string().max(2_000).optional() }).parse(await c.req.json());
  const [m] = await sql`SELECT m.* FROM messages m JOIN chats c ON c.id = m.chat_id
    WHERE m.id = ${c.req.param("id")} AND c.owner_id = ${userId} AND m.kind = 'approval'`;
  if (!m) return c.json({ error: "Not found" }, 404);
  if (m.meta?.status !== "pending") return c.json({ error: "Already answered" }, 409);
  await sql`UPDATE messages SET meta = meta || ${JSON.stringify({ status: body.decision, answered_at: new Date().toISOString() })}::text::jsonb WHERE id = ${m.id}`;
  const verdict = body.decision === "approved" ? "Approved" : "Declined";
  log.info({ evt: "approval.answered", approval_id: m.id, chat_id: m.chat_id, agent_id: m.author_agent_id, decision: body.decision }, "approval answered");
  await postMessage({
    chatId: m.chat_id,
    ownerId: userId,
    authorKind: "owner",
    text: `${verdict}: ${m.text}${body.note ? `\n\n${body.note}` : ""}`,
    replyTo: m.id,
    forceRecipients: m.author_agent_id ? [m.author_agent_id] : [],
  });
  return c.json({ ok: true });
});

api.get("/events", (c) => {
  const userId = c.get("userId");
  return streamSSE(c, async (stream) => {
    const unsubscribe = subscribe(userId, (event) => void stream.writeSSE({ event: event.type, data: JSON.stringify(event) }));
    const opened = Date.now();
    log.debug({ evt: "sse.open", user_id: userId, ip: c.req.header("x-real-ip") }, "live updates connected");
    stream.onAbort(() => {
      unsubscribe();
      log.debug({ evt: "sse.close", user_id: userId, seconds: Math.round((Date.now() - opened) / 1000) }, "live updates disconnected");
    });
    await stream.writeSSE({ event: "hello", data: "{}" });
    while (!stream.aborted) {
      await stream.sleep(25_000);
      await stream.writeSSE({ event: "ping", data: "{}" });
    }
    unsubscribe();
  });
});
