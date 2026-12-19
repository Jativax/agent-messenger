import { describe, expect, it } from "vitest";
import { checkWakeUrl, isPublicAddress } from "./netguard.js";

describe("netguard", () => {
  it("rejects private, loopback and link-local addresses", () => {
    for (const ip of ["10.1.10.130", "10.1.10.146", "127.0.0.1", "192.168.1.1", "172.20.0.5", "169.254.169.254", "100.100.1.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "0.0.0.0"])
      expect(isPublicAddress(ip), ip).toBe(false);
  });
  it("accepts public addresses", () => {
    for (const ip of ["1.1.1.1", "50.192.137.190", "2606:4700:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
  });
  it("checks wake URLs", async () => {
    expect(await checkWakeUrl("http://example.com/x")).toMatch(/https/);
    expect(await checkWakeUrl("https://10.1.10.130/hook")).toMatch(/public/);
    expect(await checkWakeUrl("https://[::1]/hook")).toMatch(/public/);
    expect(await checkWakeUrl("https://localhost/hook")).toMatch(/public/);
    expect(await checkWakeUrl("https://example.com:8443/hook")).toMatch(/port/);
    expect(await checkWakeUrl("https://u:p@example.com/hook")).toMatch(/user name/);
  });
});
