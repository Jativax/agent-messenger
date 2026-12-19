const BASE = process.env.BASE_URL ?? "http://localhost:8090";
const EMAIL = process.env.OWNER_EMAIL;
const PASSWORD = process.env.OWNER_PASSWORD;
let cookie = "";

async function api(path, method = "GET", body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = r.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const data = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(data)}`);
  return data;
}

let rpcId = 1;
async function mcp(key, method, params) {
  const r = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
  });
  const data = await r.json();
  if (data.error) throw new Error(JSON.stringify(data.error));
  return data.result;
}
const tool = async (key, name, args = {}) => {
  const res = await mcp(key, "tools/call", { name, arguments: args });
  const text = res.content[0].text;
  try { return JSON.parse(text); } catch { return { raw: text, isError: res.isError }; }
};
const check = (cond, label) => { console.log(`${cond ? "PASS" : "FAIL"} ${label}`); if (!cond) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await api("/api/login", "POST", { email: EMAIL, password: PASSWORD });
const a = await api("/api/agents", "POST", { name: "Smoke Alpha", platform: "other" });
const b = await api("/api/agents", "POST", { name: "Smoke Beta", platform: "other" });
const keyA = a.pairing_message.match(/am_[0-9a-f]{64}/)[0];
const keyB = b.pairing_message.match(/am_[0-9a-f]{64}/)[0];

const init = await mcp(keyA, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
check(init.instructions.includes("Smoke Alpha"), "initialize returns briefing");
const tools = await mcp(keyA, "tools/list", {});
check(tools.tools.length === 10, `10 tools listed (${tools.tools.length})`);
await mcp(keyB, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });

const firstA = await tool(keyA, "get_new_messages");
check(firstA.messages.length === 1 && firstA.messages[0].expects_your_reply, "connection check message delivered");
const r1 = await tool(keyA, "reply", { chat_id: a.chat_id, text: "Hola, listo." });
check(r1.ok, "agent replies in 1:1");
const r2 = await tool(keyA, "reply", { chat_id: a.chat_id, text: "Otra vez" });
check(r2.ok === false, "second reply without new message is not posted");
await tool(keyA, "report_setup", { how: "watcher", check_every_seconds: 60, name: "Alpha" });

const g = await api("/api/chats", "POST", { agent_ids: [a.id, b.id], name: "Smoke group" });
await tool(keyB, "get_new_messages");
await api(`/api/chats/${g.id}/messages`, "POST", { text: "Hola a todos" });
const gA = await tool(keyA, "get_new_messages");
const gB = await tool(keyB, "get_new_messages");
check(gA.messages[0]?.expects_your_reply && gB.messages[0]?.expects_your_reply, "broadcast wakes both");

await api(`/api/chats/${g.id}/messages`, "POST", { text: "@Smoke Beta solo tú" });
const mA = await tool(keyA, "get_new_messages");
const mB = await tool(keyB, "get_new_messages");
check(mA.messages[0]?.expects_your_reply === false && mB.messages[0]?.expects_your_reply === true, "@mention wakes only Beta");

await wait(4100);
const c1 = await tool(keyA, "check_messages");
check(c1.new_messages === 0, "check_messages counts only messages for you");
const tooSoon = await tool(keyA, "check_messages");
check(tooSoon.isError === true, "check_messages rate limited");

for (let i = 0; i < 4; i++) {
  const [me, other, otherName] = i % 2 === 0 ? [keyB, keyA, "Alpha"] : [keyA, keyB, "Smoke Beta"];
  const r = await tool(me, "reply", { chat_id: g.id, text: `@${otherName} turno ${i}`, send_anyway: true });
  if (i < 3) check(r.passed_to.length === 1, `hop ${r.hop} passes to other agent`);
  else check(r.passed_to.length === 0, `hop ${r.hop} past the cap wakes nobody`);
  await tool(other, "get_new_messages");
}

const appr = await tool(keyA, "request_approval", { chat_id: g.id, request: "Publicar el post del lanzamiento" });
await api(`/api/approvals/${appr.approval_id}`, "POST", { decision: "approved" });
const after = await tool(keyA, "get_new_messages");
check(after.messages.some((m) => m.text.startsWith("Approved:") && m.expects_your_reply), "approval answer reaches the agent");
const afterB = await tool(keyB, "get_new_messages");
check(!afterB.messages.some((m) => m.text.startsWith("Approved:")), "approval answer does not reach other agents");

const yes = await fetch(`${BASE}/mcp/check`, { headers: { authorization: `Bearer ${keyA}` } }).then((r) => r.text());
check(yes === "no", "/mcp/check answers no when nothing waits");
const bad = await fetch(`${BASE}/mcp`, { method: "POST", headers: { authorization: "Bearer nope" } });
check(bad.status === 401, "bad key is refused");

const state = await api("/api/state");
check(state.agents.find((x) => x.id === a.id).name === "Alpha", "report_setup renames agent");
await api(`/api/agents/${a.id}`, "DELETE");
await api(`/api/agents/${b.id}`, "DELETE");
await api(`/api/chats/${g.id}`, "DELETE");
console.log(process.exitCode ? "SMOKE FAILED" : "SMOKE OK");
