import postgres from "postgres";
import { readdir, readFile } from "node:fs/promises";
import { config } from "./config.js";
import { log } from "./logger.js";

export const sql = postgres(config.databaseUrl, { max: 10, onnotice: () => {} });
export type Sql = typeof sql;

export async function migrate(): Promise<void> {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const dir = new URL("./migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const [done] = await sql`SELECT 1 FROM schema_migrations WHERE name = ${file}`;
    if (done) continue;
    const body = await readFile(new URL(file, dir), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`INSERT INTO schema_migrations (name) VALUES (${file})`;
    });
    log.info({ evt: "db.migration", file }, "migration applied");
  }
}
