CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text UNIQUE NOT NULL,
  name text NOT NULL DEFAULT 'Owner',
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  name_locked boolean NOT NULL DEFAULT false,
  platform text NOT NULL DEFAULT 'other',
  color text NOT NULL DEFAULT '#5b6cff',
  key_hash text UNIQUE NOT NULL,
  key_hint text NOT NULL,
  wake_url text,
  wake_key text,
  wake_last_status integer,
  wake_last_at timestamptz,
  wake_proven_at timestamptz,
  setup_how text,
  check_every_seconds integer,
  cannot_wake text,
  setup_note text,
  verified_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chats (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('direct', 'group')),
  name text,
  owner_read_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_members (
  chat_id text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  agent_id text NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, agent_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id text PRIMARY KEY,
  seq bigserial UNIQUE,
  chat_id text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  author_kind text NOT NULL CHECK (author_kind IN ('owner', 'agent', 'system')),
  author_agent_id text REFERENCES agents(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'approval', 'waiting', 'system')),
  text text NOT NULL,
  mentions text[] NOT NULL DEFAULT '{}',
  reply_to text,
  hop integer NOT NULL DEFAULT 0,
  meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_chat_seq ON messages (chat_id, seq);

CREATE TABLE IF NOT EXISTS deliveries (
  message_id text NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  agent_id text NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  expects_reply boolean NOT NULL,
  read_at timestamptz,
  replied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, agent_id)
);
CREATE INDEX IF NOT EXISTS deliveries_unread ON deliveries (agent_id) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
