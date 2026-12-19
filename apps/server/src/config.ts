function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 8090),
  databaseUrl: required("DATABASE_URL"),
  publicUrl: (process.env.PUBLIC_URL ?? "http://localhost:8090").replace(/\/$/, ""),
  ownerEmail: process.env.OWNER_EMAIL ?? "",
  ownerPassword: process.env.OWNER_PASSWORD ?? "",
  maxAgentHops: Number(process.env.MAX_AGENT_HOPS ?? 3),
  webDir: process.env.WEB_DIR ?? new URL("../../web/dist", import.meta.url).pathname,
  secureCookies: (process.env.PUBLIC_URL ?? "").startsWith("https://"),
};
