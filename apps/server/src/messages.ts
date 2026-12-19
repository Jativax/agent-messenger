import { config } from "./config.js";
import { newId } from "./crypto.js";
import { sql } from "./db.js";
import { publish } from "./events.js";
import { log, textField } from "./logger.js";
import { findMentions, route } from "./mentions.js";
import { scheduleWake } from "./wake.js";

export interface PostInput {
  chatId: string;
  ownerId: string;
  authorKind: "owner" | "agent" | "system";
  authorAgentId?: string;
  text: string;
  kind?: "text" | "approval" | "waiting" | "system";
  meta?: Record<string, unknown>;
  replyTo?: string;
  forceRecipients?: string[];
}

export async function chatMembers(chatId: string) {
  return sql<{ id: string; name: string }[]>`
    SELECT a.id, a.name FROM chat_members m JOIN agents a ON a.id = m.agent_id
    WHERE m.chat_id = ${chatId} ORDER BY m.added_at`;
}

async function currentHop(chatId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM messages
    WHERE chat_id = ${chatId} AND author_kind = 'agent' AND kind = 'text'
      AND seq > coalesce((SELECT max(seq) FROM messages WHERE chat_id = ${chatId} AND author_kind = 'owner'), 0)`;
  return (row?.n ?? 0) + 1;
}

export async function postMessage(input: PostInput) {
  const members = await chatMembers(input.chatId);
  const mentions = findMentions(input.text, members).filter((id) => id !== input.authorAgentId);
  const hop = input.authorKind === "agent" ? await currentHop(input.chatId) : 0;
  const id = newId("m");
  const [message] = await sql`
    INSERT INTO messages (id, chat_id, author_kind, author_agent_id, kind, text, mentions, reply_to, hop, meta)
    VALUES (${id}, ${input.chatId}, ${input.authorKind}, ${input.authorAgentId ?? null}, ${input.kind ?? "text"},
      ${input.text}, ${mentions}::text[], ${input.replyTo ?? null}, ${hop}, ${JSON.stringify(input.meta ?? {})}::text::jsonb)
    RETURNING *`;

  let routes: { agentId: string; expectsReply: boolean }[] = [];
  if (input.forceRecipients) {
    routes = input.forceRecipients.map((agentId) => ({ agentId, expectsReply: true }));
  } else if (input.authorKind !== "system" && (input.kind ?? "text") === "text") {
    routes = route({
      authorKind: input.authorKind,
      authorAgentId: input.authorAgentId,
      memberIds: members.map((m) => m.id),
      mentions,
      hop,
      maxHops: config.maxAgentHops,
    });
  }
  for (const r of routes) {
    await sql`INSERT INTO deliveries (message_id, agent_id, expects_reply) VALUES (${id}, ${r.agentId}, ${r.expectsReply})
      ON CONFLICT DO NOTHING`;
    if (r.expectsReply) scheduleWake(r.agentId, input.chatId);
  }
  if (input.authorKind === "agent" && input.authorAgentId) {
    await sql`UPDATE deliveries d SET replied_at = now() FROM messages m
      WHERE d.message_id = m.id AND m.chat_id = ${input.chatId} AND d.agent_id = ${input.authorAgentId}
        AND d.expects_reply AND d.replied_at IS NULL`;
  }
  const woken = routes.filter((r) => r.expectsReply).map((r) => members.find((m) => m.id === r.agentId)?.name ?? r.agentId);
  log.info({
    evt: "message.posted",
    message_id: id,
    chat_id: input.chatId,
    author: input.authorKind,
    author_agent_id: input.authorAgentId,
    author_agent: input.authorAgentId ? members.find((m) => m.id === input.authorAgentId)?.name : undefined,
    kind: input.kind ?? "text",
    hop,
    hop_cap_hit: input.authorKind === "agent" && hop > config.maxAgentHops,
    mentions: mentions.map((m) => members.find((x) => x.id === m)?.name ?? m),
    members: members.map((m) => m.name),
    wakes: woken,
    fyi: routes.filter((r) => !r.expectsReply).map((r) => members.find((m) => m.id === r.agentId)?.name ?? r.agentId),
    reply_to: input.replyTo,
    meta: input.meta,
    ...textField(input.text),
  }, "message posted");
  publish(input.ownerId, { type: "message", chatId: input.chatId });
  return message!;
}

export async function createChat(ownerId: string, agentIds: string[], name?: string | null) {
  const kind = agentIds.length === 1 && !name ? "direct" : "group";
  if (kind === "direct") {
    const [existing] = await sql`
      SELECT c.id FROM chats c JOIN chat_members m ON m.chat_id = c.id
      WHERE c.owner_id = ${ownerId} AND c.kind = 'direct' AND m.agent_id = ${agentIds[0]!}`;
    if (existing) return existing.id as string;
  }
  const id = newId("c");
  await sql.begin(async (tx) => {
    await tx`INSERT INTO chats (id, owner_id, kind, name) VALUES (${id}, ${ownerId}, ${kind}, ${name ?? null})`;
    for (const agentId of agentIds) await tx`INSERT INTO chat_members (chat_id, agent_id) VALUES (${id}, ${agentId})`;
  });
  publish(ownerId, { type: "chats" });
  return id;
}
