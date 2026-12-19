export class LoginRequired extends Error {}

export async function call<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401 && !path.endsWith("/login")) throw new LoginRequired();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Error ${response.status}`);
  return data as T;
}

export interface Agent {
  id: string;
  name: string;
  platform: string;
  color: string;
  key_hint: string;
  status: "pending" | "instant" | "watcher" | "needs_wake_link" | "manual";
  verified_at: string | null;
  last_seen_at: string | null;
  wake_url: string | null;
  wake_last_status: number | null;
  wake_last_at: string | null;
  setup_how: string | null;
  check_every_seconds: number | null;
  cannot_wake: string | null;
  setup_note: string | null;
}

export interface Chat {
  id: string;
  kind: "direct" | "group";
  name: string | null;
  member_ids: string[];
  unread: number;
  approvals: number;
  last_text: string | null;
  last_at: string | null;
  last_author_kind: string | null;
  last_agent: string | null;
}

export interface State {
  me: { id: string; email: string; name: string };
  mcp_url: string;
  max_agent_hops: number;
  agents: Agent[];
  chats: Chat[];
}

export interface Delivery {
  agent_id: string;
  expects_reply: boolean;
  read_at: string | null;
  replied_at: string | null;
}

export interface Message {
  id: string;
  seq: number;
  chat_id: string;
  author_kind: "owner" | "agent" | "system";
  author_agent_id: string | null;
  kind: "text" | "approval" | "waiting" | "system";
  text: string;
  mentions: string[];
  reply_to: string | null;
  hop: number;
  meta: { status?: string };
  created_at: string;
  deliveries: Delivery[];
}
