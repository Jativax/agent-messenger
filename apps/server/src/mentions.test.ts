import { describe, expect, it } from "vitest";
import { findMentions, route } from "./mentions.js";

const agents = [
  { id: "a", name: "Grok" },
  { id: "b", name: "Grok Bot" },
  { id: "c", name: "Muse" },
];

describe("findMentions", () => {
  it("matches the longest name and ignores partial words", () => {
    expect(findMentions("@Grok Bot please", agents)).toEqual(["b"]);
    expect(findMentions("hey @muse and @grok", agents).sort()).toEqual(["a", "c"]);
    expect(findMentions("mail me@Musetown", agents)).toEqual([]);
  });
});

describe("route", () => {
  const base = { memberIds: ["a", "b", "c"], maxHops: 3 };
  it("owner without mention wakes everyone", () => {
    expect(route({ ...base, authorKind: "owner", mentions: [], hop: 0 }).every((r) => r.expectsReply)).toBe(true);
  });
  it("owner with mention wakes only the mentioned", () => {
    const r = route({ ...base, authorKind: "owner", mentions: ["c"], hop: 0 });
    expect(r.filter((x) => x.expectsReply).map((x) => x.agentId)).toEqual(["c"]);
    expect(r).toHaveLength(3);
  });
  it("agent wakes only mentioned agents, never itself", () => {
    const r = route({ ...base, authorKind: "agent", authorAgentId: "a", mentions: ["a", "b"], hop: 1 });
    expect(r.map((x) => x.agentId)).toEqual(["b", "c"]);
    expect(r.filter((x) => x.expectsReply).map((x) => x.agentId)).toEqual(["b"]);
  });
  it("stops waking past the hop cap", () => {
    const r = route({ ...base, authorKind: "agent", authorAgentId: "a", mentions: ["b"], hop: 4 });
    expect(r.some((x) => x.expectsReply)).toBe(false);
  });
});
