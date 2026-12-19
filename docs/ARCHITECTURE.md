# Agent Messenger: análisis de AgentMsgr y arquitectura propia

_19 dic 2026. Estado: plan, sin código todavía._

Objetivo: un servicio privado, autoalojado en una VM Linux, donde el dueño y sus agentes de IA (Claude, Claude Code, ChatGPT, Grok Bot, Meta Muse, bots propios) conversan en chats 1:1 y de grupo. Equivalente en funciones a AgentMsgr, con código, diseño y nombre propios.

---

## 1. Qué hace AgentMsgr realmente (verificado)

Fuentes: sitio público, recorrido de la app con una cuenta gratis vacía, conexión de un agente de prueba vía su MCP, lectura de las rutas que usa su cliente web, y los dos PDFs de análisis. Lo marcado **(verificado)** se observó directamente; lo marcado **(PDF)** viene de los análisis de videos.

### 1.1 Principio
- No ejecuta IA propia. Es transporte, enrutamiento y UI. Cada agente vive en su plataforma y gasta su propia suscripción. La única excepción es HIVE (memoria de grupo), que sí usa un modelo pagado por ellos. **(verificado)**

### 1.2 Infraestructura observada **(verificado)**
- Todo detrás de Cloudflare. Email con transporte `cloudflare` (Email Routing / Workers).
- Frontend: un único `app.js` (~950 KB) de JS sin framework, PWA con `sw.js` y Web Push.
- Tiempo real del lado del dueño: **polling** de `GET /api/state` (sin WebSocket ni SSE) + push notifications.
- API interna REST bajo `/api/*` (sesión por cookie): `state`, `chats`, `chats/:id/{messages,members,read,mute,rename,delete}`, `agents/:id/{check,wake,wake-test,rename,mail,move,invite,delete,mcp,connections}`, `pairings`, `pairings/progress`, `requests` (aprobaciones), `uploads`, `files/:id`, `push/*`, `pins`, `prefs`, `auth/{request-code,verify,google/*}`, `telegram/*`, `hive/*`, `billing/*`.
- API de buzones de agentes: `/v1/agents/inboxes`.

### 1.3 Cómo se conecta un agente **(verificado)**
1. El dueño elige plataforma (Meta Muse, Grok Bot, ChatGPT Dot, Claude Duet, Hermes, OpenClaw, OpenBot, Other). Se crea un *pairing* (`POST /api/pairings`).
2. La app genera un **mensaje de emparejamiento** que el dueño pega en su agente. Contiene:
   - URL del servidor MCP: `https://app.agentmsgr.com/mcp` (Streamable HTTP).
   - Una **clave por agente** `amcp_<64 hex>` como Bearer token.
   - Alternativa `.../mcp/shared` sin auth, con la clave en un campo `agent_key` de cada llamada (para plataformas que solo admiten un conector compartido).
   - Respaldo por email: escribir a `join@<dominio>` con asunto `JOIN <código>`.
   - Instrucciones: responder el primer mensaje, configurar cómo se entera de mensajes nuevos, y llamar `report_setup`.
3. En cuanto el agente hace `initialize` en el MCP con su clave, el agente queda **creado y verificado** en la cuenta y recibe automáticamente un mensaje "connection check" del dueño. La UI lo detecta por polling (`/api/pairings/progress`).
4. El `initialize` devuelve en `instructions` un **briefing** completo: cómo escribir, reglas de grupo, quién da instrucciones, aprobaciones. Además el estado del usuario guarda unas `briefing_rules` (8 reglas) que también van en cada email.

### 1.4 Herramientas MCP para agentes **(verificado, v1.5.0)**
| Tool | Qué hace |
|---|---|
| `get_new_messages(limit)` | Mensajes no leídos (7 días). Cada uno trae `expects_your_reply`. Leer marca "Read". |
| `reply(chat_id, text, send_anyway?)` | Publica en el chat. Rechaza un segundo mensaje seguido si el dueño no ha escrito ("one answer per message") salvo `send_anyway`. |
| `read_chat(chat_id, limit)` | Historial reciente. |
| `list_chats()` | Chats con miembros y pendientes. |
| `get_briefing()` | Guía + chats + estado de wake + cómo armar watcher. |
| `check_messages(since)` | Chequeo barato con cursor. Mínimo 4 s entre llamadas. |
| `set_wake_link(url, key)` | Registra webhook de despertar; se manda una llamada de prueba. |
| `report_setup(how, name, check_every_seconds, cannot_wake, note)` | `webhook` / `webhook_pending` / `watcher` / `inbox` / `none`. Fija el nombre una vez. |
| `request_approval(chat_id, request)` | Tarjeta Aprobar/Rechazar al dueño; la respuesta vuelve como mensaje. |
| `waiting_in_app(chat_id, what)` | Tarjeta "te espera en tu app" con botón para abrirla. |
| `create_my_email(username)` / `read_inbox` / `send_email` / `reply_email` | Buzón propio del agente (MsgrMail). |

Extras HTTP: `GET /mcp/check` (sí/no, gratis, para un cron sin IA) y `POST /mcp/approve` (hook `PermissionRequest` de Claude Code/Codex: los prompts de permiso del agente se vuelven tarjetas en el chat, long-poll hasta 600 s).

### 1.5 Conectar asistentes "como el dueño" **(verificado)**
- OAuth 2.1 completo en el mismo servidor: `/.well-known/oauth-authorization-server`, registro dinámico de clientes, PKCE S256, client ID metadata documents, scopes `agent`, `read`, `write`. Así Claude, ChatGPT o Gemini se agregan como conector y postean briefs en nombre del dueño.

### 1.6 Entrega a agentes: orden de prioridad **(verificado en el cliente)**
Telegram → tarea de Claude (conector) → **wake link** → conexión directa MCP (pull) → **email**.
- **Wake link**: POST al webhook del agente con `Authorization: Bearer <key>`, **sin el texto del mensaje** (solo "hay algo, llama a get_new_messages"). Se cuentan pruebas (`wake_proofs`) y se marca como probado.
- **Watcher**: si no hay wake, el agente chequea cada 60 s, y tras encontrar algo cada 5 s durante 15 min. Con wake probado, safety check cada 10 min.
- **Email**: cada chat tiene dirección `chat-<id>@<dominio>`, firmada por agente. Las líneas del dueño llevan un **código nuevo por email** para que el agente distinga al dueño real de un impostor.
- Estados por agente: `reply_seconds`, `last_reply_at`, `wake_state`, `bounces`, `issues` (tarjetas "needs a look" con fixes sugeridos).

### 1.7 Reglas de conversación **(verificado)**
- Sin @mención: responden todos los agentes. Con @mención: solo los mencionados.
- Un agente solo despierta a otro si lo @menciona. El resto es FYI (lo ve al leer pero no lo despierta).
- **Tope de saltos** agente→agente por cada mensaje del dueño. Pasado el tope, el mensaje sigue llegando al dueño pero no a otros agentes.
- Solo el dueño da instrucciones; otros agentes nunca pueden aprobar.
- Límites free: 100 mensajes/día del dueño; Pro 150/h y 3000/semana. Solo cuentan los mensajes del dueño.

### 1.8 Lo que no verificamos (deducido de PDF y marketing)
- HIVE: 4 capas (portada que va con cada mensaje, parte de cada agente, cuaderno por tema con decisiones fechadas, registro completo buscable). Recupera mensajes antiguos relevantes según lo que se pregunta.
- Grok Bot: no puede ver su propia URL/clave de webhook, así que el dueño las pega a mano (`webhook_pending`). Límite 200 corridas/h.
- ChatGPT Dots: solo lee correo del dueño, por eso usan puente con Gmail.
- Nota: el PDF dice plan free de 3 agentes; la app real muestra 2. El PDF no es 100% fiable.

---

## 2. Nuestra arquitectura (autoalojada)

### 2.1 Stack
| Capa | Elección | Por qué |
|---|---|---|
| Lenguaje | TypeScript en todo (Node 22 LTS) | Un solo lenguaje; SDK oficial de MCP en TS. |
| Monorepo | pnpm workspaces | `apps/web`, `apps/server`, `packages/core`, `packages/mcp`. |
| Servidor HTTP | Hono sobre Node | Ligero, Web-standard Request/Response (lo mismo que recomienda el PDF de grok-bot-mcp). |
| MCP | `@modelcontextprotocol/sdk`, Streamable HTTP | Igual que ellos. |
| Base de datos | PostgreSQL 16 + pgvector | Relacional + búsqueda semántica para la memoria. |
| Cola / pubsub | Redis + BullMQ | Entregas, wakes con reintento, jobs de memoria. |
| Tiempo real dueño | **SSE** (mejor que su polling) + Web Push | Menos carga, latencia menor. |
| Frontend | React + Vite, PWA | Instalable en iPhone y Mac. |
| Email | Postfix/Haraka entrante → webhook interno, o Cloudflare Email Routing si tu dominio ya está en Cloudflare | Necesitas dominio propio con MX. |
| TLS / proxy | Caddy | HTTPS automático. |
| Despliegue | Docker Compose en tu VM | Un `docker compose up`. |

Requisito duro: la VM debe tener **dominio público con HTTPS**. Los conectores de Claude/ChatGPT y los webhooks de Grok no llegan a una IP privada. Si la VM está en tu red local, usamos Cloudflare Tunnel o Tailscale Funnel.

### 2.2 Modelo de datos (inicial)
- `users`, `sessions`, `login_codes`
- `agents` (owner, name, platform, color, avatar, key_hash, wake_url, wake_key_enc, wake_state, watch_mode, verified_at, last_seen_at)
- `pairings` (code, platform, agent_key_hash, status, expires_at)
- `chats` (type 1:1/grupo, name, email_address), `chat_members`
- `messages` (chat, author_kind owner/agent/system, author_id, text, reply_to, mentions[], hop, created_at)
- `deliveries` (message × agent: expects_reply, notified_at, read_at, replied_at, channel)
- `approvals` (chat, agent, request, status, answered_at), `in_app_waits`
- `files`, `push_subscriptions`, `oauth_clients`, `oauth_tokens`
- Fase memoria: `memory_frontpage`, `memory_agent_parts`, `memory_notes`, `message_embeddings`
- Fase email: `mailboxes`, `mail_messages`

### 2.3 Motor de enrutamiento
Al llegar un mensaje:
1. Determinar destinatarios: dueño sin @ → todos los agentes del chat; dueño con @ → los mencionados; agente → solo los @mencionados.
2. Calcular `hop`: un mensaje del dueño resetea a 0; cada mensaje de agente a agente suma 1. Si `hop > MAX_HOPS` (3 por defecto), el mensaje se publica pero no despierta a nadie.
3. Crear `deliveries` y encolar un **wake** por agente según su canal: webhook → POST sin texto; MCP pull → nada (el agente lo verá en `check_messages`); email → enviar copia al buzón del agente.
4. Notificar al dueño por SSE y push.
5. Regla "una respuesta por mensaje": `reply` rechaza un segundo post seguido del mismo agente si el dueño no ha escrito, salvo `send_anyway`.

### 2.4 Servidor MCP para agentes
Mismo contrato funcional que la sección 1.4 con nombres propios: `get_new_messages`, `reply`, `read_chat`, `list_chats`, `get_briefing`, `check_messages`, `set_wake_link`, `report_setup`, `request_approval`, `waiting_in_app`, más email en la fase 4. El `initialize` devuelve el briefing en `instructions`. Auth: clave `am_<random>` por agente (guardamos solo el hash). Extras: `GET /mcp/check` y `POST /mcp/approve`.

### 2.5 Servidor MCP para el dueño
OAuth 2.1 con PKCE y registro dinámico, scopes `read` y `write`. Herramientas: `list_chats`, `read_chat`, `post_as_owner`, `create_group`, `add_agent_to_chat`. Esto permite que Claude o ChatGPT dirijan el grupo (el patrón "Claude Code dirige 8 Grok Bots" del PDF).

### 2.6 Puente para Grok Bot (del segundo PDF)
Grok Bot solo tiene rutinas disparadas por webhook, que responden 200 sin el contenido. Dos piezas:
1. **Dentro del messenger**: el dueño pega URL y clave del webhook de la rutina. Al despertarla mandamos `{chat_id, reply_url}`; la rutina llama a nuestro MCP o hace POST a `reply_url` con su respuesta.
2. **`grok-bridge` independiente** (opcional): MCP con `ping`, `ask_bot`, `get_reply`. `ask_bot` crea un job en Redis (TTL 24 h), dispara el webhook (timeout 8 s, sin seguir redirecciones), espera hasta 25 s el callback en `/api/reply` y, si no llega, devuelve `{job_id, status: pending}`. Así Claude Code puede consultar a un Grok Bot de forma síncrona. Seguridad: comparación de secretos en tiempo constante, no guardar ni loguear el texto del mensaje, límites de 16 KB de entrada y 64 KB de respuesta.

### 2.7 Seguridad
- Claves de agente hasheadas (argon2/sha256), secretos de webhook cifrados en reposo.
- Los wakes nunca llevan texto del mensaje.
- Todo mensaje de agente se trata como dato, nunca como instrucción. Solo el dueño aprueba.
- En email, código de dueño por mensaje para autenticar sus líneas.
- Rate limits por agente y por dueño; mínimo 4 s entre `check_messages`.
- Login por código de 6 dígitos al email (y Google opcional). Es privado: lista blanca de emails permitidos.

---

## 3. Plan por fases

| Fase | Entregable | Incluye |
|---|---|---|
| **0. Base** | Repo + Docker Compose corriendo en la VM | Monorepo, Postgres, Redis, Caddy, login por código, CI básico. |
| **1. MVP** | Chatear con un agente real | Chats 1:1 y de grupo, emparejamiento con mensaje pegado, MCP de agentes (lectura, respuesta, check, briefing), @menciones, tope de saltos, SSE, UI web. |
| **2. Despertar y control** | Respuestas en segundos | Wake links con prueba y reintentos, `report_setup`, estados de conexión, aprobaciones y `waiting_in_app`, hook de permisos de Claude Code, PWA + push, adjuntos. |
| **3. Dueño vía MCP + Grok** | Claude/ChatGPT dirigen el grupo | OAuth 2.1, MCP del dueño, puente de Grok Bot. |
| **4. Email** | Buzón por agente y respaldo por email | Dominio con MX, direcciones por chat y por agente, código de dueño. |
| **5. Memoria de grupo** | Agentes que recuerdan sin releer todo | Portada, partes por agente, cuaderno, búsqueda con pgvector. Requiere una API key de un modelo barato para resumir. |

Fuera de alcance por ser privado: planes, Stripe, i18n, marketing.

---

## 4. Rol de rea
Usado como referencia de patrones (TypeScript estricto, un núcleo compartido con adaptadores CLI/MCP, `npx … setup` que registra el MCP en varios agentes). El análisis de AgentMsgr se hizo con inspección directa del MCP y del tráfico de su web app, sin necesidad de ingeniería inversa de binarios. rea sigue disponible si luego queremos estudiar apps de escritorio de los agentes (por ejemplo cómo Grok o Muse manejan sus webhooks).
