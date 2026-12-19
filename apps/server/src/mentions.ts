export interface NamedAgent {
  id: string;
  name: string;
}

export function findMentions(text: string, agents: NamedAgent[]): string[] {
  let lower = text.toLowerCase();
  const found = new Set<string>();
  const byLength = [...agents].sort((a, b) => b.name.length - a.name.length);
  for (const agent of byLength) {
    const needle = `@${agent.name.toLowerCase()}`;
    let from = 0;
    while (true) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      const before = at === 0 ? " " : lower[at - 1];
      const after = lower[at + needle.length] ?? " ";
      if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after)) {
        found.add(agent.id);
        lower = lower.slice(0, at) + " ".repeat(needle.length) + lower.slice(at + needle.length);
        from = at + needle.length;
        continue;
      }
      from = at + needle.length;
    }
  }
  return [...found];
}

export interface RouteInput {
  authorKind: "owner" | "agent";
  authorAgentId?: string;
  memberIds: string[];
  mentions: string[];
  hop: number;
  maxHops: number;
}

export interface Route {
  agentId: string;
  expectsReply: boolean;
}

export function route(input: RouteInput): Route[] {
  const others = input.memberIds.filter((id) => id !== input.authorAgentId);
  if (input.authorKind === "owner") {
    const targets = input.mentions.length ? new Set(input.mentions) : new Set(others);
    return others.map((agentId) => ({ agentId, expectsReply: targets.has(agentId) }));
  }
  const canWake = input.hop <= input.maxHops;
  const targets = new Set(input.mentions);
  return others.map((agentId) => ({ agentId, expectsReply: canWake && targets.has(agentId) }));
}
