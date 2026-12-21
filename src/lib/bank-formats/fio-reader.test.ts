import { EventEmitter } from "node:events";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFioPeriod } from "./fio-reader";
vi.mock("server-only", () => ({}));
const get = vi.hoisted(() => vi.fn());
const validate = vi.hoisted(() => vi.fn());
vi.mock("node:https", () => ({ get }));
vi.mock("./fio-period", () => ({ validateFioPeriod: validate }));
const period = {
  from: "2026-03-01",
  to: "2026-03-31",
  account: "2100000007/2010",
  currency: "CZK",
};
const token = "synthetic_example_0000000000";
const allow = vi.fn(async () => true);
function reply(statusCode = 200, complete = true, size = 3) {
  get.mockImplementationOnce((options, cb) => {
    const response = Object.assign(new EventEmitter(), {
      statusCode,
      complete,
      headers: { "content-length": size },
      destroy: vi.fn(),
    });
    cb(response);
    response.emit("data", Buffer.from("csv"));
    response.emit("end");
    return new EventEmitter();
  });
}
describe("Fio read-only download", () => {
  beforeEach(() => vi.clearAllMocks());
  it("only requests one period and validates before returning", async () => {
    reply();
    const bytes = await readFioPeriod(period, token, allow);
    expect(allow).toHaveBeenCalledWith(
      expect.stringMatching(/^[a-f0-9]{64}$/),
      31,
    );
    expect(get).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        hostname: "fioapi.fio.cz",
        path:
          "/v1/rest/periods/" +
          token +
          "/2026-03-01/2026-03-31/transactions.csv",
      }),
      expect.any(Function),
    );
    expect(validate).toHaveBeenCalledWith(bytes, period);
  });
  it.each([
    { from: "2026-02-31" },
    { to: "2026-04-01" },
    { account: "invalid" },
    { currency: "XXX" },
  ])("refuses bad configuration %o", async (patch) => {
    await expect(
      readFioPeriod({ ...period, ...patch }, token, allow),
    ).rejects.toThrow();
    expect(allow).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
  it("refuses a concurrent request", async () => {
    await expect(
      readFioPeriod(period, token, async () => false),
    ).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
  it.each([
    [302, true, 0],
    [429, true, 0],
    [200, false, 3],
    [200, true, 6000000],
  ] as const)(
    "rejects redirects, errors, truncation and oversized data",
    async (status, complete, size) => {
      reply(status, complete, size);
      await expect(readFioPeriod(period, token, allow)).rejects.toThrow(
        "nelze bezpečně",
      );
      expect(validate).not.toHaveBeenCalled();
    },
  );
  it("does not propagate provider error text", async () => {
    get.mockImplementationOnce(() => {
      throw Error(token);
    });
    await expect(readFioPeriod(period, token, allow)).rejects.not.toThrow(
      token,
    );
  });
});
