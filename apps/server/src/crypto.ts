import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const newId = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;
export const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString("hex")}`;
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(expected, actual);
}
