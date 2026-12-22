import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(process.cwd(), "src");
const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
  (file) => /\.tsx?$/.test(file) && !/\.test\.|print/.test(file),
);
const source = new Map(files.map((file) => [file, readFileSync(join(root, file), "utf8")]));

const routes = files
  .filter((file) => /^app\/(.*\/)?(page|route)\.tsx?$/.test(file))
  .map((file) =>
    "/" + relative("app", file).split("/").slice(0, -1).filter((part) => !part.startsWith("(")).join("/"))
  .map((route) => new RegExp("^" + route.replace(/\[\.\.\.[^\]]+\]/g, ".+").replace(/\[[^\]]+\]/g, "[^/]+") + "$"));

/** Targets written in the code; `${…}` inside a path stands for one segment. */
const targets = [...source].flatMap(([file, text]) =>
  [...text.matchAll(/(?:href[=:]\s*\{?|(?:router\.)?(?:push|replace|redirect)\()\s*(["`])((?:\/|#)[^"`\s]*)\1/g)].map((match) => ({
    file,
    target: match[2].replace(/\$\{[^}]*\}/g, "x"),
  })));

describe("internal links", () => {
  it("finds the links it is meant to check", () => {
    expect(targets.length).toBeGreaterThan(80);
  });

  it("every link leads to a page that exists", () => {
    const broken = targets.filter(({ target }) => {
      // "/invoices/" + id: the rest of the path is added at run time.
      const path = target.split(/[?#]/)[0].replace(/(.)\/$/, "$1/x");
      return path && !routes.some((route) => route.test(path));
    });
    expect(broken).toEqual([]);
  });

  it("every anchor has a matching element", () => {
    const all = [...source.values()].join("\n");
    const broken = targets.filter(({ target }) => {
      const hash = target.split("#")[1];
      return hash && !/x$|^payment-/.test(hash) && !new RegExp(`id=(?:"|\\{")${hash}"`).test(all);
    });
    expect(broken).toEqual([]);
  });
});
