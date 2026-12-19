import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { promises as dns } from "node:dns";

// Addresses a wake link must never reach: our own machine and private networks
// (the LAN with the proxy and other services), plus link-local and other special ranges.
const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  // ::ffff:0:0/96 is handled in isPublicAddress: BlockList would also match plain IPv4 against it.
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32],
  ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, bits, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return false;
  if (family === 6 && ip.toLowerCase().startsWith("::ffff:")) {
    const v4 = ip.slice(7);
    if (isIP(v4) === 4) return !blocked.check(v4, "ipv4");
    return false;
  }
  return !blocked.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/** Checks a wake link before saving it: https only, standard port, and every address it resolves to is public. */
export async function checkWakeUrl(raw: string): Promise<string | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return "The wake link is not a valid URL."; }
  if (u.protocol !== "https:") return "The wake link must be https.";
  if (u.username || u.password) return "The wake link must not contain a user name or password.";
  if (u.port && u.port !== "443") return "The wake link must use the standard https port.";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return isPublicAddress(host) ? null : "The wake link must point to a public internet address.";
  let addrs: string[];
  try { addrs = (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address); }
  catch { return "The wake link's host name does not resolve."; }
  if (!addrs.length || addrs.some((a) => !isPublicAddress(a))) return "The wake link must point to a public internet address.";
  return null;
}

/** DNS lookup for outgoing wake calls that refuses private addresses at connect time (blocks DNS rebinding). */
export function publicOnlyLookup(
  hostname: string,
  options: { all?: boolean; family?: number | string } | number,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
): void {
  const opts = typeof options === "number" ? { family: options } : options;
  dnsLookup(hostname, { ...opts, all: true, verbatim: true } as never, (err: NodeJS.ErrnoException | null, list: LookupAddress[]) => {
    if (err) return callback(err, "");
    const ok = list.filter((a) => isPublicAddress(a.address));
    if (!ok.length || ok.length !== list.length) {
      const e = new Error(`blocked: ${hostname} resolves to a private address`) as NodeJS.ErrnoException;
      e.code = "EBLOCKED";
      return callback(e, "");
    }
    if (opts.all) return callback(null, ok);
    callback(null, ok[0].address, ok[0].family);
  });
}
