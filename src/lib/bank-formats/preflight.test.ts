import { describe, it, expect } from "vitest";
import { statementProblem } from "./preflight";
import { detectStatementFormat } from "./detect";
describe("bank statement preflight", () => {
  it.each([
    "%PDF-1.6",
    "-----BEGIN PGP MESSAGE-----",
    "Salted__",
    "-----BEGIN PRIVATE KEY-----",
    "<HTML lang='cs'>",
    "PK\x03\x04",
    "Rar!",
    "\0abc",
  ])("rejects misleading CSV extension for %s", (prefix) => {
    const bytes = new TextEncoder().encode(prefix + ";date;amount");
    expect(statementProblem(bytes)).toBeTruthy();
    expect(detectStatementFormat(bytes, "bank.csv")).toBeNull();
  });
  it("keeps Central European CSV and UTF-16 BOMs distinct from encryption", () => {
    for (const data of [
      [0xff, 0xfe, 65, 0, 59, 0, 66, 0],
      [0xfe, 0xff, 0, 65, 0, 59, 0, 66],
      [200, 225, 115, 116, 107, 97, 59, 73, 68],
    ]) {
      const bytes = Uint8Array.from(data);
      expect(statementProblem(bytes)).toBeNull();
      expect(detectStatementFormat(bytes, "bank.csv")).toBe("csv");
    }
  });
});
