import { createRequire } from "node:module";
import type { NextConfig } from "next";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const configPath = require.resolve("../../next.config.js");
// next.config.js skládá CSP při načtení podle proměnných prostředí, proto se
// pro každou kombinaci načítá znovu.
const nextConfig = () => {
  delete require.cache[configPath];
  return require(configPath) as NextConfig;
};

async function csp(path: string) {
  const response = await unstable_getResponseFromNextConfig({ url: `https://www.splatno.com${path}`, nextConfig: nextConfig() });
  const header = response.headers.get("content-security-policy") ?? "";
  return Object.fromEntries(header.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name, ...values] = part.split(/\s+/);
    return [name, values];
  }));
}

describe("content security policy", () => {
  it("lets the page frame only its own documents and PDFs it built in the browser (report printing)", async () => {
    const policy = await csp("/reports");
    expect(policy["frame-src"]).toEqual(["'self'", "blob:"]);
  });

  it("still forbids other sites from framing Splatno and keeps the strict defaults", async () => {
    const policy = await csp("/reports");
    expect(policy["frame-ancestors"]).toEqual(["'none'"]);
    expect(policy["default-src"]).toEqual(["'self'"]);
    expect(policy["object-src"]).toEqual(["'none'"]);
  });
});

describe("content security policy for local Supabase", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    delete require.cache[configPath];
  });

  it("in development lets the browser reach a Supabase running on loopback", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const policy = await csp("/invoices/import");
    expect(policy["connect-src"]).toContain("http://127.0.0.1:54321");
    expect(policy["img-src"]).toContain("http://127.0.0.1:54321");
  });

  it("never adds a non-loopback Supabase origin, even in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://attacker.example:54321");
    const policy = await csp("/invoices/import");
    expect(policy["connect-src"]).toEqual(["'self'", "https://*.supabase.co", "wss://*.supabase.co"]);
  });

  it("keeps the production policy unchanged when Supabase is on loopback", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const policy = await csp("/invoices/import");
    expect(policy["connect-src"]).toEqual(["'self'", "https://*.supabase.co", "wss://*.supabase.co"]);
  });
});
