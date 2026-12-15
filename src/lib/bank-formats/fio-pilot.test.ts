import { describe, expect, it, vi, beforeEach } from "vitest";
import type { RequestIdentity } from "../auth";
import { fioAvailable, pilotStatement } from "./fio-pilot";
vi.mock("server-only", () => ({}));
const read = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => new Uint8Array([1, 2, 3])),
);
vi.mock("./fio-reader", () => ({ readFioPeriod: read }));
const reserve = () => read.mock.calls[0][2] as (k: string) => Promise<boolean>;
const org = "org-pilot";
const account = "2100000007/2010";
const token = "synthetic_example_0000000000";
const day = "2026-01-05";
type Options = {
  organization?: string;
  support?: boolean;
  primary?: string;
  reserved?: boolean;
  rpcError?: boolean;
};

// Fake Supabase: only the two reads and the reservation RPC this module makes.
function identity(options: Options = {}) {
  const rpc = vi.fn(async () => ({
    data: options.reserved ?? true,
    error: options.rpcError ? Error("rpc") : null,
  }));
  const from = (table: string) => {
    const company = { bank_account_czk: options.primary ?? account };
    const result = { data: table === "organizations" ? company : [], error: null };
    const builder = {
      select: () => builder,
      eq: () => builder,
      single: async () => result,
      then: (resolve: (value: typeof result) => unknown) => resolve(result),
    };
    return builder;
  };
  return {
    support: options.support ?? false,
    membership: { organization_id: options.organization ?? org },
    service: { rpc, from },
  } as unknown as RequestIdentity & { service: { rpc: typeof rpc } };
}

describe("Fio pilot connection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("SPLATNO_PILOT_ORGS", org);
    vi.stubEnv("SPLATNO_FIO_ORG", org);
    vi.stubEnv("SPLATNO_FIO_READ_TOKEN", token);
    vi.stubEnv("SPLATNO_FIO_ACCOUNT", account);
    vi.stubEnv("SPLATNO_FIO_CURRENCY", "CZK");
  });
  it("is available only for the configured pilot organization", () => {
    expect(fioAvailable(identity())).toBe(true);
    expect(fioAvailable(identity({ organization: "org-other" }))).toBe(false);
    expect(fioAvailable(identity({ support: true }))).toBe(false);
  });
  it.each([
    "SPLATNO_PILOT_ORGS",
    "SPLATNO_FIO_ORG",
    "SPLATNO_FIO_READ_TOKEN",
    "SPLATNO_FIO_ACCOUNT",
    "SPLATNO_FIO_CURRENCY",
  ])("fails closed without %s", async (name) => {
    vi.stubEnv(name, "");
    expect(fioAvailable(identity())).toBe(false);
    await expect(pilotStatement(identity(), day)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
  it.each([
    ["cross-tenant access", identity({ organization: "org-other" }), day],
    ["support access", identity({ support: true }), day],
    ["an unknown bank account", identity({ primary: "2900123451/0800" }), day],
    ["an unfinished day", identity(), "2099-01-01"],
  ])("refuses %s", async (_label, caller, requested) => {
    await expect(pilotStatement(caller, requested)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
  it("reads one day scoped to the organization account", async () => {
    const caller = identity();
    const statement = await pilotStatement(caller, day);
    expect(statement.account).toMatch(/^CZ\d{2}20100000002100000007$/);
    expect(statement.file.name).toBe("fio-" + day + ".csv");
    expect(read).toHaveBeenCalledExactlyOnceWith(
      { account: statement.account, currency: "CZK", from: day, to: day },
      token,
      expect.any(Function),
    );
    await expect(reserve()("digest")).resolves.toBe(true);
    expect(caller.service.rpc).toHaveBeenCalledWith("reserve_fio_read", {
      token_digest: "digest",
    });
  });
  it.each([{ reserved: false }, { rpcError: true }])(
    "fails the reservation closed %o",
    async (patch) => {
      await pilotStatement(identity(patch), day);
      await expect(reserve()("digest")).resolves.toBe(false);
    },
  );
});
