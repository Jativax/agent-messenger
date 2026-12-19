import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { call, LoginRequired, type Agent, type Chat, type Message, type State } from "./api";
import { RichText, timeLabel } from "./text";

const PLATFORMS = [
  ["claude-code", "Claude Code"],
  ["claude", "Claude"],
  ["chatgpt", "ChatGPT"],
  ["codex", "Codex"],
  ["grok", "Grok Bot"],
  ["muse", "Meta Muse"],
  ["openclaw", "OpenClaw"],
  ["other", "Otro"],
] as const;

const STATUS: Record<Agent["status"], [string, string]> = {
  pending: ["Esperando conexión", "idle"],
  instant: ["Despertar instantáneo", "ok"],
  watcher: ["Revisa cada cierto tiempo", "warn"],
  needs_wake_link: ["Falta pegar su webhook", "warn"],
  manual: ["Solo cuando se lo pides", "warn"],
};

function Avatar({ name, color, size = 36 }: { name: string; color: string; size?: number }) {
  return (
    <span className="avatar" style={{ background: color, width: size, height: size, fontSize: size * 0.42 }}>
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await call("/api/login", "POST", { email, password });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <img src="/icon.svg" width={48} height={48} alt="" />
        <h1>Agent Messenger</h1>
        <p className="muted">Tu sala privada para hablar con tus agentes.</p>
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <input type="password" placeholder="Contraseña" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error">{error}</p>}
        <button className="primary">Entrar</button>
      </form>
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function CopyBox({ text, label = "Copiar mensaje" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copybox">
      <pre>{text}</pre>
      <button
        className="primary"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? "Copiado" : label}
      </button>
    </div>
  );
}

function AddAgent({ state, onClose, onOpenChat }: { state: State; onClose: () => void; onOpenChat: (id: string) => void }) {
  const [name, setName] = useState("");
  const [platform, setPlatform] = useState("claude-code");
  const [result, setResult] = useState<{ id: string; chat_id: string; pairing_message: string } | null>(null);
  const [error, setError] = useState("");
  const agent = result ? state.agents.find((a) => a.id === result.id) : undefined;

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      setResult(await call("/api/agents", "POST", { name: name || PLATFORMS.find((p) => p[0] === platform)![1], platform }));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <Modal title="Conectar un agente" onClose={onClose}>
      {!result ? (
        <form onSubmit={create} className="stack">
          <label>
            ¿Dónde vive tu agente?
            <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
              {PLATFORMS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            Nombre (el agente puede proponer el suyo)
            <input value={name} maxLength={30} placeholder="Ej. Investigador" onChange={(e) => setName(e.target.value)} />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary">Crear mensaje de conexión</button>
        </form>
      ) : (
        <div className="stack">
          <ol className="steps">
            <li>Copia el mensaje.</li>
            <li>Pégalo en el chat de tu agente.</li>
            <li>Si te pide permiso, acepta.</li>
          </ol>
          <CopyBox text={result.pairing_message} />
          <p className="muted small">La clave solo se muestra ahora. Si se pierde, genera otra desde los detalles del agente.</p>
          <div className={`pairing ${agent?.verified_at ? "done" : ""}`}>
            {agent?.verified_at ? (
              <>
                <strong>{agent.name} está conectado.</strong>
                <button className="primary" onClick={() => onOpenChat(result.chat_id)}>Abrir el chat</button>
              </>
            ) : (
              <>
                <span className="spinner" /> Esperando a que el agente se conecte…
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function NewGroup({ state, onClose, onOpenChat }: { state: State; onClose: () => void; onOpenChat: (id: string) => void }) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const { id } = await call<{ id: string }>("/api/chats", "POST", { agent_ids: picked, name: name || null });
      onOpenChat(id);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Modal title="Nuevo chat de grupo" onClose={onClose}>
      <form onSubmit={create} className="stack">
        <input value={name} maxLength={60} placeholder="Nombre del grupo" onChange={(e) => setName(e.target.value)} />
        <div className="picklist">
          {state.agents.length === 0 && <p className="muted">Primero conecta un agente.</p>}
          {state.agents.map((a) => (
            <label key={a.id} className="pick">
              <input
                type="checkbox"
                checked={picked.includes(a.id)}
                onChange={(e) => setPicked(e.target.checked ? [...picked, a.id] : picked.filter((x) => x !== a.id))}
              />
              <Avatar name={a.name} color={a.color} size={28} />
              <span>{a.name}</span>
              <span className="muted small">{STATUS[a.status][0]}</span>
            </label>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={picked.length === 0}>Crear grupo</button>
      </form>
    </Modal>
  );
}

function AgentDetails({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const [name, setName] = useState(agent.name);
  const [wakeUrl, setWakeUrl] = useState("");
  const [wakeKey, setWakeKey] = useState("");
  const [note, setNote] = useState("");
  const [pairing, setPairing] = useState("");
  const [label, tone] = STATUS[agent.status];

  async function run(fn: () => Promise<unknown>, done: string) {
    setNote("");
    try {
      await fn();
      setNote(done);
    } catch (err) {
      setNote((err as Error).message);
    }
  }

  return (
    <Modal title={agent.name} onClose={onClose}>
      <div className="stack">
        <div className="status-row">
          <span className={`dot ${tone}`} /> {label}
          {agent.last_seen_at && <span className="muted small"> · visto {timeLabel(agent.last_seen_at)}</span>}
        </div>
        {(agent.cannot_wake || agent.setup_note) && <p className="muted small">{agent.cannot_wake ?? agent.setup_note}</p>}
        <label>
          Nombre
          <div className="row">
            <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
            <button onClick={() => run(() => call(`/api/agents/${agent.id}`, "PATCH", { name }), "Nombre guardado")}>Guardar</button>
          </div>
        </label>
        <fieldset>
          <legend>Despertar instantáneo (webhook)</legend>
          <p className="muted small">
            {agent.wake_url ? `Actual: ${agent.wake_url} · último estado ${agent.wake_last_status ?? "—"}` : "Sin webhook. Pega la URL y la clave de la rutina del agente (por ejemplo, Grok Bot)."}
          </p>
          <input placeholder="https://…" value={wakeUrl} onChange={(e) => setWakeUrl(e.target.value)} />
          <input placeholder="Clave (Bearer), opcional" value={wakeKey} onChange={(e) => setWakeKey(e.target.value)} />
          <div className="row">
            <button
              disabled={!wakeUrl}
              onClick={() => run(() => call(`/api/agents/${agent.id}`, "PATCH", { wake_url: wakeUrl, wake_key: wakeKey || null }), "Webhook guardado")}
            >
              Guardar webhook
            </button>
            <button disabled={!agent.wake_url} onClick={() => run(async () => {
              const r = await call<{ ok: boolean; status: number | null; error?: string }>(`/api/agents/${agent.id}/wake-test`, "POST");
              if (!r.ok) throw new Error(`La prueba falló (${r.status ?? r.error})`);
            }, "La prueba funcionó")}>
              Probar
            </button>
          </div>
        </fieldset>
        <fieldset>
          <legend>Clave de conexión</legend>
          <p className="muted small">Termina en …{agent.key_hint}. Generar una nueva desconecta la anterior.</p>
          <button onClick={() => run(async () => setPairing((await call<{ pairing_message: string }>(`/api/agents/${agent.id}/rotate-key`, "POST")).pairing_message), "Clave nueva generada")}>
            Generar clave nueva
          </button>
          {pairing && <CopyBox text={pairing} />}
        </fieldset>
        {note && <p className="note">{note}</p>}
        <button
          className="danger"
          onClick={() => {
            if (confirm(`¿Eliminar a ${agent.name} y su chat? No se puede deshacer.`)) void call(`/api/agents/${agent.id}`, "DELETE").then(onClose);
          }}
        >
          Eliminar agente
        </button>
      </div>
    </Modal>
  );
}

function ChatView({ chat, state, refreshKey, onOpenAgent }: { chat: Chat; state: State; refreshKey: number; onOpenAgent: (a: Agent) => void }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const agentsById = useMemo(() => new Map(state.agents.map((a) => [a.id, a])), [state.agents]);
  const members = chat.member_ids.map((id) => agentsById.get(id)).filter(Boolean) as Agent[];
  const names = members.map((m) => m.name);
  const title = chat.kind === "group" ? chat.name ?? "Grupo" : members[0]?.name ?? "Chat";

  const load = useCallback(async () => {
    const r = await call<{ messages: Message[] }>(`/api/chats/${chat.id}/messages`);
    setMessages(r.messages);
  }, [chat.id]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length, chat.id]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await call(`/api/chats/${chat.id}/messages`, "POST", { text: text.trim() });
      setText("");
      await load();
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  async function answer(m: Message, decision: "approved" | "declined") {
    await call(`/api/approvals/${m.id}`, "POST", { decision });
    await load();
  }

  const mentionQuery = /(?:^|\s)@([\p{L}\p{N}_ ]{0,20})$/u.exec(text)?.[1];
  const suggestions = mentionQuery !== undefined && chat.kind === "group"
    ? members.filter((m) => m.name.toLowerCase().startsWith(mentionQuery.toLowerCase())).slice(0, 5)
    : [];

  function pickMention(name: string) {
    setText(text.replace(/@([\p{L}\p{N}_ ]{0,20})$/u, `@${name} `));
    inputRef.current?.focus();
  }

  return (
    <section className="chat">
      <header className="chat-head">
        <div className="chat-title">
          {chat.kind === "group" ? (
            <div className="stacked-avatars">
              {members.slice(0, 3).map((m) => <Avatar key={m.id} name={m.name} color={m.color} size={30} />)}
            </div>
          ) : members[0] ? (
            <Avatar name={members[0].name} color={members[0].color} />
          ) : null}
          <div>
            <strong>{title}</strong>
            <div className="muted small">
              {chat.kind === "group"
                ? `${members.length} agentes · sin @ responden todos`
                : members[0] && STATUS[members[0].status][0]}
            </div>
          </div>
        </div>
        <div className="chips">
          {members.map((m) => (
            <button key={m.id} className="chip" onClick={() => onOpenAgent(m)} title="Detalles del agente">
              <span className={`dot ${STATUS[m.status][1]}`} /> {m.name}
            </button>
          ))}
        </div>
      </header>

      <div className="messages" ref={listRef}>
        {messages.length === 0 && <p className="empty">Todavía no hay mensajes.</p>}
        {messages.map((m) => {
          const agent = m.author_agent_id ? agentsById.get(m.author_agent_id) : undefined;
          const mine = m.author_kind === "owner";
          const readers = m.deliveries.filter((d) => d.read_at).map((d) => agentsById.get(d.agent_id)?.name).filter(Boolean);
          if (m.kind === "approval") {
            return (
              <div key={m.id} className="card approval">
                <div className="muted small">{agent?.name ?? "Agente"} necesita tu OK</div>
                <RichText text={m.text} names={names} />
                {m.meta.status === "pending" ? (
                  <div className="row">
                    <button className="ghost" onClick={() => answer(m, "declined")}>Rechazar</button>
                    <button className="primary" onClick={() => answer(m, "approved")}>Aprobar</button>
                  </div>
                ) : (
                  <div className={`verdict ${m.meta.status}`}>{m.meta.status === "approved" ? "Aprobado" : "Rechazado"}</div>
                )}
              </div>
            );
          }
          if (m.kind === "waiting") {
            return (
              <div key={m.id} className="card waiting">
                <div className="muted small">Te espera en la app de {agent?.name ?? "el agente"}</div>
                {m.text}
              </div>
            );
          }
          return (
            <div key={m.id} className={`msg ${mine ? "mine" : ""} ${m.author_kind === "system" ? "system" : ""}`}>
              {!mine && agent && <Avatar name={agent.name} color={agent.color} size={28} />}
              <div className="bubble-wrap">
                {!mine && <div className="author" style={{ color: agent?.color }}>{agent?.name ?? "Sistema"}</div>}
                <div className="bubble">
                  <RichText text={m.text} names={names} />
                </div>
                <div className="meta">
                  {timeLabel(m.created_at)}
                  {mine && m.deliveries.length > 0 && (
                    <> · {readers.length ? `Leído por ${readers.join(", ")}` : "Enviado"}</>
                  )}
                  {!mine && m.hop > state.max_agent_hops && <> · no despertó a nadie (tope)</>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <form className="composer" onSubmit={send}>
        {suggestions.length > 0 && (
          <div className="suggest">
            {suggestions.map((s) => (
              <button type="button" key={s.id} onClick={() => pickMention(s.name)}>
                <Avatar name={s.name} color={s.color} size={22} /> {s.name}
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          placeholder={chat.kind === "group" ? "Escribe a todos, o @menciona a uno" : `Escribe a ${title}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button className="primary send" disabled={!text.trim() || sending} aria-label="Enviar">↑</button>
      </form>
    </section>
  );
}

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [openId, setOpenId] = useState<string | null>(() => new URLSearchParams(location.search).get("chat"));
  const [dialog, setDialog] = useState<"agent" | "group" | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [query, setQuery] = useState("");

  const refresh = useCallback(async () => {
    try {
      setState(await call<State>("/api/state"));
      setNeedLogin(false);
    } catch (err) {
      if (err instanceof LoginRequired) setNeedLogin(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!state) return;
    const source = new EventSource("/api/events");
    const onAny = (e: MessageEvent) => {
      void refresh();
      const data = JSON.parse(e.data || "{}");
      if (e.type === "message" && data.chatId) setRefreshKey((k) => k + 1);
    };
    for (const t of ["message", "agent", "chats"]) source.addEventListener(t, onAny as EventListener);
    return () => source.close();
  }, [state === null, refresh]);

  useEffect(() => {
    const url = new URL(location.href);
    if (openId) url.searchParams.set("chat", openId);
    else url.searchParams.delete("chat");
    history.replaceState(null, "", url);
  }, [openId]);

  if (needLogin) return <Login onDone={refresh} />;
  if (!state) return <div className="loading"><span className="spinner" /></div>;

  const agentsById = new Map(state.agents.map((a) => [a.id, a]));
  const chatTitle = (c: Chat) => (c.kind === "group" ? c.name ?? "Grupo" : agentsById.get(c.member_ids[0] ?? "")?.name ?? "Chat");
  const chats = state.chats.filter((c) => chatTitle(c).toLowerCase().includes(query.toLowerCase()));
  const open = state.chats.find((c) => c.id === openId);
  const detailAgent = details ? agentsById.get(details) : undefined;

  return (
    <div className={`shell ${open ? "has-chat" : ""}`}>
      <aside className="sidebar">
        <div className="side-head">
          <h1>Mensajes</h1>
          <div className="row">
            <button onClick={() => setDialog("group")} title="Nuevo grupo">Grupo</button>
            <button className="primary" onClick={() => setDialog("agent")}>+ Agente</button>
          </div>
        </div>
        <input className="search" placeholder="Buscar" value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul className="chatlist">
          {chats.length === 0 && (
            <li className="empty">
              <p>Conecta tu primer agente para empezar.</p>
              <button className="primary" onClick={() => setDialog("agent")}>Conectar agente</button>
            </li>
          )}
          {chats.map((c) => {
            const members = c.member_ids.map((id) => agentsById.get(id)).filter(Boolean) as Agent[];
            const first = members[0];
            return (
              <li key={c.id}>
                <button className={`chatrow ${c.id === openId ? "active" : ""}`} onClick={() => setOpenId(c.id)}>
                  {c.kind === "group" ? (
                    <span className="avatar group">{members.length}</span>
                  ) : first ? (
                    <Avatar name={first.name} color={first.color} size={40} />
                  ) : null}
                  <span className="chatrow-body">
                    <span className="chatrow-top">
                      <strong>{chatTitle(c)}</strong>
                      <span className="muted small">{timeLabel(c.last_at)}</span>
                    </span>
                    <span className="chatrow-bottom">
                      <span className="muted preview">
                        {c.last_text
                          ? `${c.last_author_kind === "owner" ? "Tú: " : c.kind === "group" && c.last_agent ? `${c.last_agent}: ` : ""}${c.last_text}`
                          : first && first.status === "pending" ? "Esperando conexión…" : ""}
                      </span>
                      {c.approvals > 0 && <span className="badge warn">OK</span>}
                      {c.unread > 0 && c.id !== openId && <span className="badge">{c.unread}</span>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="side-foot">
          <span className="muted small">{state.me.email}</span>
          <button className="ghost small" onClick={() => call("/api/logout", "POST").then(() => setNeedLogin(true))}>Salir</button>
        </div>
      </aside>
      <main className="main">
        {open ? (
          <>
            <button className="back ghost" onClick={() => setOpenId(null)}>‹ Chats</button>
            <ChatView key={open.id} chat={open} state={state} refreshKey={refreshKey} onOpenAgent={(a) => setDetails(a.id)} />
          </>
        ) : (
          <div className="welcome">
            <img src="/icon.svg" width={56} height={56} alt="" />
            <h2>Agent Messenger</h2>
            <p className="muted">Conecta tus agentes con un mensaje pegado y ponlos a trabajar juntos.</p>
            <p className="muted small">Servidor MCP: <code>{state.mcp_url}</code></p>
          </div>
        )}
      </main>
      {dialog === "agent" && <AddAgent state={state} onClose={() => setDialog(null)} onOpenChat={(id) => { setDialog(null); setOpenId(id); }} />}
      {dialog === "group" && <NewGroup state={state} onClose={() => setDialog(null)} onOpenChat={(id) => { setDialog(null); setOpenId(id); }} />}
      {detailAgent && <AgentDetails agent={detailAgent} onClose={() => setDetails(null)} />}
    </div>
  );
}
