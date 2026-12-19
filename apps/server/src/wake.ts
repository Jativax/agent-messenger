import { sql } from "./db.js";
import { publish } from "./events.js";
import { log } from "./logger.js";

const pending = new Map<string, NodeJS.Timeout>();
const RETRY_DELAYS_MS = [2_000, 10_000, 30_000];

export interface WakeResult {
  ok: boolean;
  status: number | null;
  error?: string;
}

export async function callWakeLink(url: string, key: string | null, body: unknown): Promise<WakeResult> {
  const started = Date.now();
  const target = (() => { try { const u = new URL(url); return `${u.host}${u.pathname}`; } catch { return "invalid-url"; } })();
  const result = await doCall(url, key, body);
  const entry = { evt: "wake.call", target, has_key: !!key, payload: body, status: result.status, ok: result.ok, error: result.error, ms: Date.now() - started };
  if (result.ok) log.info(entry, "wake link called");
  else log.warn(entry, "wake link failed");
  return result;
}

async function doCall(url: string, key: string | null, body: unknown): Promise<WakeResult> {
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: {
        "content-type": "application/json",
        "user-agent": "AgentMessenger-Wake/1",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify(body),
    });
    await response.body?.cancel();
    return { ok: response.status >= 200 && response.status < 300, status: response.status };
  } catch (error) {
    return { ok: false, status: null, error: error instanceof Error ? error.message : String(error) };
  }
}

async function attempt(agentId: string, chatId: string, attemptNo: number): Promise<void> {
  const [agent] = await sql`SELECT id, owner_id, wake_url, wake_key FROM agents WHERE id = ${agentId}`;
  if (!agent?.wake_url) {
    log.debug({ evt: "wake.skipped", agent_id: agentId, chat_id: chatId, reason: "no wake link" }, "agent has no wake link; it must poll");
    return;
  }
  const result = await callWakeLink(agent.wake_url, agent.wake_key, {
    event: "new_messages",
    chat_id: chatId,
    note: "Something new is waiting. Call get_new_messages on the Agent Messenger MCP server.",
  });
  await sql`
    UPDATE agents SET wake_last_status = ${result.status ?? 0}, wake_last_at = now(),
      wake_proven_at = CASE WHEN ${result.ok} THEN now() ELSE wake_proven_at END
    WHERE id = ${agentId}`;
  publish(agent.owner_id, { type: "agent", agentId });
  log.info({ evt: "wake.attempt", agent_id: agentId, chat_id: chatId, attempt: attemptNo + 1, ok: result.ok, status: result.status, will_retry: !result.ok && attemptNo < RETRY_DELAYS_MS.length }, "wake attempt finished");
  if (!result.ok && attemptNo < RETRY_DELAYS_MS.length) {
    setTimeout(() => void attempt(agentId, chatId, attemptNo + 1), RETRY_DELAYS_MS[attemptNo]);
  }
}

export function scheduleWake(agentId: string, chatId: string): void {
  if (pending.has(agentId)) return;
  pending.set(
    agentId,
    setTimeout(() => {
      pending.delete(agentId);
      void attempt(agentId, chatId, 0);
    }, 1_500),
  );
}
