// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EskoAssistantProvider } from "@/components/esko/esko-context";
import { AppShell, AppSidebar } from "./app-shell";
import { canAccessPage, type AccessRole } from "@/lib/role-access";

const state = vi.hoisted(() => ({
  pathname: "/dashboard",
  replace: vi.fn(),
  confirm: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("next/link", () => ({
  default: ({
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock("@/components/company-logo", () => ({
  CompanyLogo: () => <span>Logo firmy</span>,
}));
vi.mock("@/components/esko/esko-assistant", () => ({
  EskoAssistant: () => null,
}));
vi.mock("@/components/popup-fitter", () => ({ PopupFitter: () => null }));
vi.mock("@/lib/confirm-action", () => ({ confirmAction: state.confirm }));
vi.mock("@/lib/sign-out", () => ({ signOutCurrentSession: state.signOut }));

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.pathname = "/dashboard";
  state.replace.mockReset();
  state.signOut.mockReset();
  state.confirm.mockReset().mockResolvedValue(false);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render(role: AccessRole = "admin", path = "/dashboard", pilot = false) {
  state.pathname = path;
  await act(async () =>
    root.render(
      <EskoAssistantProvider><AppSidebar
        initialProfile={{
          role,
          name: "Anna Nováková",
          email: "anna@example.invalid",
          companyName: "Ukázková firma",
          pilot,
        }}
        invoiceCount={35}
      /></EskoAssistantProvider>,
    ),
  );
}
const mainLinks = () =>
  Array.from(
    container.querySelectorAll<HTMLAnchorElement>(
      ".desktop-navigation .nav-item-group > a",
    ),
  );

describe("shared workspace navigation", () => {
  it.each([
    "/dashboard",
    "/invoices",
    "/invoices/payments/archive",
    "/reminders",
    "/customers",
    "/reports",
    "/settings/email-template",
    "/predplatne",
  ])("keeps one set of top-level destinations on %s", async (path) => {
    await render("admin", path);
    expect(mainLinks().map((a) => a.getAttribute("href"))).toEqual([
      "/dashboard",
      "/invoices",
      "/invoices/payments",
      "/reminders",
      "/customers",
      "/reports",
      "/settings",
    ]);
    expect(container.querySelector(".brand")?.textContent).toBe("splatno");
    expect(container.querySelector(".user-card")?.textContent).toContain(
      "Anna Nováková",
    );
    expect(container.querySelectorAll(".user-card")).toHaveLength(1);
  });
  it("collapses the desktop menu to icons, remembers it and expands it again", async () => {
    const profile = { role: "admin" as const, name: "Anna Nováková", email: "anna@example.invalid", companyName: "Ukázková firma" };
    const toggle = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    await act(async () => root.render(<AppShell initialProfile={profile} initialNav="full"><main /></AppShell>));
    expect(container.querySelector('[data-nav="full"]')).not.toBeNull();
    await act(async () => toggle("Sbalit menu")!.click());
    expect(container.querySelector('[data-nav="rail"]')).not.toBeNull();
    expect(document.cookie).toContain("splatno-nav=rail");
    expect(mainLinks()).toHaveLength(7);
    await act(async () => toggle("Rozbalit menu")!.click());
    expect(container.querySelector('[data-nav="full"]')).not.toBeNull();
    expect(document.cookie).toContain("splatno-nav=full");
  });
  it("offers recurring and received invoices only in the pilot and never to a viewer", async () => {
    const pages = () => ["/invoices/recurring", "/invoices/received"].filter((href) => container.querySelector(`.desktop-navigation a[href="${href}"]`));
    await render("accounting", "/invoices", true);
    expect(pages()).toHaveLength(2);
    await render("accounting", "/invoices");
    expect(pages()).toHaveLength(0);
    await render("viewer", "/invoices", true);
    expect(pages()).toHaveLength(0);
  });
  it.each(["viewer", "accounting", "admin"] as const)(
    "preserves %s route restrictions for parent and child links",
    async (role) => {
      await render(role, "/invoices");
      const links = Array.from(
        container.querySelectorAll<HTMLAnchorElement>(".desktop-navigation a"),
      );
      expect(
        links.every((a) => canAccessPage(role, a.getAttribute("href")!)),
      ).toBe(true);
      const invoiceChildren = [
        "/invoices/import",
        "/invoices/create",
        "/invoices/new",
        "/invoices/archive",
      ];
      expect(
        Array.from(
          container.querySelectorAll<HTMLAnchorElement>(
            ".desktop-navigation .nav-subitems a",
          ),
          (link) => link.getAttribute("href"),
        ),
      ).toEqual(invoiceChildren.filter((href) => canAccessPage(role, href)));
      if (role === "viewer")
        expect(mainLinks().map((a) => a.textContent)).toEqual([
          "Nástěnka",
          "Faktury35",
          "Zákazníci",
          "Reporty",
        ]);
    },
  );
  it("opens only the active section's sublinks, at every size", async () => {
    await render("admin", "/invoices/payments");
    const hrefs = Array.from(
      container.querySelectorAll<HTMLAnchorElement>(".desktop-navigation .nav-item-group > div a"),
      (link) => link.getAttribute("href"),
    );
    // Faktury and Nastavení stay closed; nothing is rendered for them.
    expect(hrefs).toEqual(["/invoices/payments/archive"]);
  });
  it("belongs to payments rather than invoices on a nested payment route", async () => {
    await render("admin", "/invoices/payments/archive");
    expect(
      container
        .querySelector('.desktop-navigation a[href="/invoices"]')
        ?.classList.contains("active"),
    ).toBe(false);
    expect(
      container
        .querySelector(
          '.desktop-navigation a[href="/invoices/payments/archive"]',
        )
        ?.getAttribute("aria-current"),
    ).toBe("page");
    expect(
      container.querySelector(".mobile-navigation-current strong")?.textContent,
    ).toBe("Platby");
  });
  it("shows a dedicated sign-out icon instead of an account menu", async () => {
    await render();
    const card = container.querySelector(".user-card")!;
    const button = card.querySelector<HTMLButtonElement>('button[aria-label="Odhlásit se"]')!;
    expect(button).not.toBeNull();
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.textContent).toBe("");
    expect(button.title).toBe("Odhlásit se");
    expect(card.querySelector("details, summary, a")).toBeNull();
    expect(container.querySelector('.desktop-navigation a[href="/settings"]')).not.toBeNull();
  });
  it("retains the existing sign-out confirmation and does not log out when declined", async () => {
    await render();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.user-card button[aria-label="Odhlásit se"]')!.click(),
    );
    expect(state.confirm).toHaveBeenCalledOnce();
    expect(state.signOut).not.toHaveBeenCalled();
  });
  it("checks the active firm and asks before leaving for another account", async () => {
    await render("accounting");
    const button = container.querySelector<HTMLButtonElement>('.user-card button[aria-haspopup="dialog"]')!;
    expect(button.getAttribute("aria-label")).toContain("Ukázková firma, Účetní");
    await act(async () => button.click());
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({
      description: expect.stringContaining("Ukázková firma pod účtem anna@example.invalid"),
      confirmLabel: "Odhlásit a změnit účet",
    }));
    expect(state.signOut).not.toHaveBeenCalled();
  });
  it("does not invalidate other tabs or proceed to login if changing accounts fails", async () => {
    state.confirm.mockResolvedValue(true);
    state.signOut.mockRejectedValue(new Error("Odhlášení se nepodařilo."));
    await render("accounting");
    const before = localStorage.getItem("splatno:account-change");
    const button = container.querySelector<HTMLButtonElement>('.user-card button[aria-haspopup="dialog"]')!;
    await act(async () => button.click());
    expect(state.signOut).toHaveBeenCalledOnce();
    expect(localStorage.getItem("splatno:account-change")).toBe(before);
    expect(button.disabled).toBe(false);
    expect(container.querySelector(".sidebar-logout-error")?.textContent).toBe("Odhlášení se nepodařilo.");
  });
  it("invalidates other tabs only after a successful logout and navigates to the generic login", async () => {
    state.confirm.mockResolvedValue(true);
    state.signOut.mockResolvedValue(undefined);
    await render("accounting");
    const button = container.querySelector<HTMLButtonElement>('.user-card button[aria-haspopup="dialog"]')!;
    const replace = vi.fn();
    const browser = window;
    vi.stubGlobal("window", new Proxy(browser, {
      get(target, key) {
        return key === "location" ? {...target.location, replace} : Reflect.get(target, key, target);
      },
    }));
    try {
      await act(async () => button.click());
      expect(state.signOut).toHaveBeenCalledOnce();
      expect(replace).toHaveBeenCalledWith("/login");
      expect(localStorage.getItem("splatno:account-change")).toMatch(/^\d+$/);
    } finally {
      vi.stubGlobal("window", browser);
      localStorage.removeItem("splatno:account-change");
    }
  });
  it("reports sign-out failure and allows retrying", async () => {
    state.confirm.mockResolvedValue(true);
    state.signOut.mockRejectedValue(new Error("Odhlášení se nepodařilo."));
    await render();
    await act(async () => container.querySelector<HTMLButtonElement>('.user-card button[aria-label="Odhlásit se"]')!.click());
    expect(state.signOut).toHaveBeenCalledOnce();
    expect(container.querySelector('.sidebar-logout-error')?.textContent).toBe("Odhlášení se nepodařilo.");
    expect(container.querySelector<HTMLButtonElement>('.user-card button[aria-label="Odhlásit se"]')!.disabled).toBe(false);
  });
});
