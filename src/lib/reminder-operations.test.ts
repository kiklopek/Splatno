import { expect, it } from "vitest";
import type { RequestIdentity } from "./auth";
import { loadReminderOperations } from "./reminder-page-data";

function fixture(fail = false) {
  const service = {
    from(table: string) {
      return {
        data: null as unknown,
        count: null as number | null,
        error: null as string | null,
        select() {
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        maybeSingle() {
          return this;
        },
        in() {
          return this;
        },
        not() {
          return this;
        },
        eq(key: string, value: string) {
          if (key === "organization_id") expect(value).toBe("tenant");
          return this;
        },
        or(filter: string) {
          expect(table).toBe("reminder_log");
          expect(filter).toBe(
            "status.eq.failed,delivery_status.in.(delayed,bounced,complained,failed)",
          );
          return this;
        },
        range(start: number, end: number) {
          if (fail) this.error = "offline";
          this.count = 27;
          this.data = Array.from({ length: 27 }, (_, i) => ({
            id: String(i),
            delivery_status: "bounced",
            error_message: "old",
          })).slice(start, end + 1);
          return this;
        },
      };
    },
  };
  return {
    service,
    membership: { role: "accounting", organization_id: "tenant" },
  } as unknown as RequestIdentity;
}
it("counts the full queue and exposes all 27 messages over two pages", async () => {
  const first = await loadReminderOperations(fixture());
  const second = await loadReminderOperations(fixture(), 2);
  expect(first.failed_total).toBe(27);
  expect(first.failed).toHaveLength(20);
  expect(second.failed).toHaveLength(7);
  expect(second.failed[0].error_message).toMatch(/odmítl/);
  expect(
    new Set([...first.failed, ...second.failed].map((item) => item.id)).size,
  ).toBe(27);
});
it("never displays a healthy state when the issues query failed", async () => {
  await expect(loadReminderOperations(fixture(true))).rejects.toMatchObject({
    status: 503,
  });
});
