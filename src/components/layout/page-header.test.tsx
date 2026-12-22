import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "./page-header";

describe("PageHeader", () => {
  it("renders one h1, the way back and actions, and marks an essential description", () => {
    const html = renderToStaticMarkup(
      <PageHeader title="Faktury" description="Popis" essential back={{ href: "/invoices", label: "Zpět" }} actions={<button>Export</button>} />,
    );
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('href="/invoices"');
    expect(html).toContain('data-essential="true"');
    expect(html).toContain("Export");
  });
  it("leaves out empty parts", () => {
    const html = renderToStaticMarkup(<PageHeader title="Faktury" />);
    expect(html).not.toContain("<p");
    expect(html).not.toContain("<a");
  });
});

describe("ActionButton", () => {
  it("keeps the full wording as the accessible name in every size", () => {
    const html = renderToStaticMarkup(<ActionButton icon="upload" label="Importovat fakturu" short="Importovat" href="/invoices/import" />);
    expect(html).toContain('aria-label="Importovat fakturu"');
    expect(html).toContain('title="Importovat fakturu"');
    expect(html).toContain(">Importovat</span>");
  });
  it("never submits a form by accident and can refuse to become an icon", () => {
    const html = renderToStaticMarkup(<ActionButton icon="upload" label="Odeslat" keepText disabled />);
    expect(html).toContain('type="button"');
    expect(html).toContain('data-keep-text="true"');
    expect(html).toContain("disabled");
  });
});
