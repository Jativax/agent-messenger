import pino from "pino";

const level = process.env.LOG_LEVEL ?? "debug";
const dir = process.env.LOG_DIR ?? "";
export const logMessageText = (process.env.LOG_MESSAGE_TEXT ?? "true") !== "false";

const targets: pino.TransportTargetOptions[] = [{ target: "pino/file", level, options: { destination: 1 } }];
if (dir) {
  targets.push({
    target: "pino-roll",
    level,
    options: {
      file: `${dir}/app`,
      extension: ".log",
      frequency: "daily",
      dateFormat: "yyyy-MM-dd",
      size: "100m",
      mkdir: true,
      symlink: true,
      limit: { count: Number(process.env.LOG_KEEP_FILES ?? 30) },
    },
  });
}

export const log = pino(
  {
    level,
    base: { svc: "agent-messenger" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        "authorization",
        "*.authorization",
        "headers.authorization",
        "password",
        "*.password",
        "key",
        "*.key",
        "wake_key",
        "*.wake_key",
        "token",
        "*.token",
        "cookie",
        "*.cookie",
      ],
      censor: "[redacted]",
    },
  },
  pino.transport({ targets }),
);

export function clip(value: unknown, max = 4000): unknown {
  if (typeof value !== "string") return value;
  return value.length > max ? `${value.slice(0, max)}…[+${value.length - max} chars]` : value;
}

export function textField(text: string): { text?: unknown; text_chars: number } {
  return logMessageText ? { text: clip(text), text_chars: text.length } : { text_chars: text.length };
}

export function scrubSecrets(text: string): string {
  return text.replace(/\b(am|amcp|s)_[0-9a-f]{32,}\b/g, "$1_[redacted]");
}
