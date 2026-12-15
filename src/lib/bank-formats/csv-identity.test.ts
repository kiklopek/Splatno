import { describe, it, expect } from "vitest";
import {
  csvIdentity,
  classifyCsvIdentity,
  CSV_IDENTITY_PREFIX,
  MAX_EXTERNAL_ID_LENGTH,
} from "./csv-identity";
import { czechAccountToIban } from "../czech-payment";

// Fiktivní, ale platné účty (projdou mod-11 / IBAN kontrolou).
const A = "6786420257/0100";
const B = "19-2000145399/0800";

const ok = (input: Parameters<typeof csvIdentity>[0]) => {
  const r = csvIdentity(input);
  if (!r.ok) throw Error("expected ok, got " + r.reason);
  return r;
};
const base = { account: A, accountVerified: true, currency: "CZK", rawId: "1" };

describe("csvIdentity – rozlišení podle účtu a měny", () => {
  it("stejné ID ze dvou účtů dá různé external_id i otisky", () => {
    const a = ok(base);
    const b = ok({ ...base, account: B });
    expect(a.externalId).not.toBe(b.externalId);
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });
  it("stejné ID na stejném účtu v jiné měně je jiný pohyb", () => {
    expect(ok(base).externalId).not.toBe(ok({ ...base, currency: "EUR" }).externalId);
  });
  it("různý zápis téhož účtu (předčíslí, IBAN, mezery) dá stejnou identitu", () => {
    const ref = ok(base).externalId;
    expect(ok({ ...base, account: "000000-6786420257/0100" }).externalId).toBe(ref);
    expect(ok({ ...base, account: " 6786420257 / 0100 " }).externalId).toBe(ref);
    expect(ok({ ...base, account: czechAccountToIban(A)! }).externalId).toBe(ref);
  });
  it("měna a ID se normalizují (trim, velká písmena měny, NFC)", () => {
    const ref = ok({ ...base, rawId: "Číslo-1" }).externalId;
    expect(ok({ ...base, currency: " czk ", rawId: "  Číslo-1 " }).externalId).toBe(ref);
    expect(ok({ ...base, rawId: "Číslo-1" }).externalId).toBe(ref);
  });
  it("ID rozlišuje velikost písmen (banka je smí rozlišovat)", () => {
    expect(ok({ ...base, rawId: "ab" }).externalId).not.toBe(ok({ ...base, rawId: "AB" }).externalId);
  });
  it("oddělovač v ID nevytvoří kolizi s jiným účtem/měnou", () => {
    const x = ok({ ...base, rawId: "1|CZK" });
    const y = ok({ ...base, rawId: "1" });
    expect(x.externalId).not.toBe(y.externalId);
  });
  it("je deterministické", () => {
    expect(ok(base)).toEqual(ok({ ...base }));
  });
});

describe("csvIdentity – formát a limity DB", () => {
  it("external_id má prefix, je v limitu 120 a otisk je 64 hex", () => {
    const r = ok({ ...base, rawId: "x".repeat(120) });
    expect(r.externalId.startsWith(CSV_IDENTITY_PREFIX)).toBe(true);
    expect(r.externalId.length).toBeLessThanOrEqual(MAX_EXTERNAL_ID_LENGTH);
    expect(r.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });
  it("legacy ID je původní ID beze změny", () => {
    expect(ok({ ...base, rawId: " TX-9 " }).legacyExternalId).toBe("TX-9");
  });
  it("nevrací číslo účtu v čitelné podobě", () => {
    const r = ok(base);
    expect(r.externalId).not.toContain("6786420257");
  });
});

describe("csvIdentity – bez ověřeného účtu nic neodhaduje", () => {
  it.each([
    [{ ...base, accountVerified: false }, "unverified_account"],
    [{ ...base, account: null }, "unverified_account"],
    [{ ...base, account: "" }, "unverified_account"],
    [{ ...base, account: "6786420258/0100" }, "invalid_account"],
    [{ ...base, account: "nesmysl" }, "invalid_account"],
    [{ ...base, currency: "Kč" }, "invalid_currency"],
    [{ ...base, currency: "" }, "invalid_currency"],
    [{ ...base, rawId: "" }, "invalid_id"],
    [{ ...base, rawId: "   " }, "invalid_id"],
    [{ ...base, rawId: "x".repeat(121) }, "invalid_id"],
    [{ ...base, rawId: "a\u0000b" }, "invalid_id"],
    [{ ...base, rawId: "a\nb" }, "invalid_id"],
  ] as const)("%o → %s", (input, reason) => {
    expect(csvIdentity(input as Parameters<typeof csvIdentity>[0])).toEqual({ ok: false, reason });
  });
  it("accountVerified musí být přesně true, ne truthy", () => {
    expect(csvIdentity({ ...base, accountVerified: "yes" as unknown as boolean }).ok).toBe(false);
  });
});

describe("classifyCsvIdentity – kompatibilita se starými pohyby", () => {
  const id = ok(base);
  const row = (external_id: string, currency = "CZK") => ({ external_id, currency });

  it("nový pohyb bez historie je new", () => {
    expect(classifyCsvIdentity(id, [])).toEqual({ status: "new" });
  });
  it("shoda nového external_id je duplicate", () => {
    expect(classifyCsvIdentity(id, [row(id.externalId)])).toEqual({ status: "duplicate" });
  });
  it("starý pohyb se stejným syrovým ID a měnou je legacy_review, ne tiché sloučení", () => {
    expect(classifyCsvIdentity(id, [row("1")])).toEqual({ status: "legacy_review", legacyExternalId: "1" });
  });
  it("starý pohyb se stejným ID v jiné měně je new", () => {
    expect(classifyCsvIdentity(id, [row("1", "EUR")])).toEqual({ status: "new" });
  });
  it("nová identita má přednost před legacy shodou", () => {
    expect(classifyCsvIdentity(id, [row("1"), row(id.externalId)])).toEqual({ status: "duplicate" });
  });
  it("identity GPC/CAMT se s CSV nezamění", () => {
    expect(classifyCsvIdentity(id, [row("gpc-1"), row("camt-1")])).toEqual({ status: "new" });
  });
  it("pohyb z jiného účtu se stejným ID je new, ne duplicate", () => {
    const other = ok({ ...base, account: B });
    expect(classifyCsvIdentity(id, [row(other.externalId)])).toEqual({ status: "new" });
  });
});
