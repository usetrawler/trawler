import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Shell } from "../server/shell.ts";
import { AppShell, type ShellPage } from "./app-shell.tsx";
import { initials } from "./initials.ts";

const shell: Shell = {
  user: { name: "Ben Ortiz", email: "ben@acme.test" },
  workspace: { name: "Acme Labs", projects: [{ id: "p1", name: "Acme Invoices", address: "app.acme.test" }, { id: "p2", name: "Globex Store", address: "shop.globex.test" }] },
};

const render = (options: { current?: ShellPage; parent?: boolean; shell?: Shell } = {}) =>
  renderToStaticMarkup(createElement(AppShell, { shell: options.shell ?? shell, current: options.current, parent: options.parent, children: "page" }));
const link = (html: string, label: string) => html.match(new RegExp(`<a [^>]*>(?:(?!</a>).)*${label}(?:(?!</a>).)*</a>`))?.[0] ?? "";
const nav = (html: string) => html.match(/<nav aria-label="Workspace".*?<\/nav>/)?.[0] ?? "";
const desktop = (html: string) => nav(html.slice(html.indexOf("lg:sticky")));
const menus = (html: string) => html.match(/<details class="[^"]*">.*?<\/details>/g) ?? [];
const marked = (html: string) => nav(html).match(/<a [^>]*aria-current="[^"]*"[^>]*>(?:(?!<\/a>).)*<\/a>/g) ?? [];

describe("AppShell", () => {
  it("leads home from the brand, and to the overview, open defects, all runs, each project, a new project and the settings from the nav", () => {
    const html = render();
    expect(link(html, "trawler")).toContain('href="/"');
    const items = [...nav(html).matchAll(/<a href="([^"]*)"[^>]*>(?:(?!<\/a>).)*?<span class="min-w-0" title="[^"]*"><span class="block truncate">([^<]*)/g)].map((m) => [m[1], m[2]]);
    expect(items).toEqual([["/", "Overview"], ["/findings", "Open defects"], ["/runs", "All runs"], ["/projects/p1/overview", "Acme Invoices"], ["/projects/p2/overview", "Globex Store"], ["/new", "Add a project"], ["/settings", "Settings"]]);
    expect(nav(html)).not.toContain("aria-current");
  });

  it("counts the open defects next to their link, says nothing at zero, and pins Settings to the foot of the sidebar", () => {
    const counted = nav(render({ shell: { ...shell, workspace: { ...shell.workspace, openDefects: 3 } } }));
    expect(link(counted, "Open defects")).toMatch(/>3<\/span><\/a>$/);
    expect(link(nav(render()), "Open defects")).toMatch(/Open defects<\/span><\/span><\/a>$/);
    expect(link(counted, "All runs")).toMatch(/All runs<\/span><\/span><\/a>$/);
    expect(nav(render())).toMatch(/<ul class="[^"]*\blg:mt-auto\b[^"]*"><li><a href="\/settings"/);
  });

  it("groups the projects, with adding one, under a Projects heading", () => {
    const html = desktop(render());
    expect(html).toMatch(/<p id="nav-projects" class="[^"]*">Projects<\/p><ul aria-labelledby="nav-projects"><li><a href="\/projects\/p1\/overview"/);
    expect(html).not.toContain("app.acme.test");
    expect(html).toMatch(/<ul aria-labelledby="nav-projects".*href="\/new".*<\/ul>/);
    expect(html).not.toMatch(/<ul aria-labelledby="nav-projects"(?:(?!<\/ul>).)*href="\/settings"/);
  });

  it("marks only the page the person is on, with a surface and weight as well as colour", () => {
    const only = (options: { current: ShellPage; parent?: boolean }) => marked(render(options));
    expect(only({ current: "overview" })).toEqual([expect.stringContaining('href="/"')]);
    expect(only({ current: "runs" })).toEqual([expect.stringContaining('href="/runs"')]);
    expect(only({ current: { project: "p2" } })).toEqual([expect.stringContaining('href="/projects/p2/overview"')]);
    expect(only({ current: "new" })).toEqual([expect.stringContaining('href="/new"')]);
    expect(only({ current: "settings" })).toEqual([expect.stringContaining('href="/settings"')]);
    expect(only({ current: { project: "gone" } })).toEqual([]);
    expect(only({ current: "runs" })[0]).toContain('aria-current="page"');
    expect(only({ current: "runs" })[0]).toMatch(/class="[^"]*\bbg-soft\b[^"]*\bfont-semibold\b/);
    expect(link(nav(render({ current: "runs" })), "Overview")).not.toContain("font-semibold");
  });

  it("marks the section a page belongs to as current without calling it the page itself", () => {
    const [runs] = marked(render({ current: "runs", parent: true }));
    expect(runs).toContain('href="/runs"');
    expect(runs).toContain('aria-current="true"');
  });

  it("names the workspace under the brand", () => {
    expect(render()).toMatch(/>trawler<\/span><span class="[^"]*" title="Acme Labs">Acme Labs<\/span>/);
  });

  it("has no header bar: the phone's Menu and the sidebar's account menu hold who is signed in, the theme and Sign out", () => {
    const html = render();
    expect(html).not.toContain("<header");
    const [phone, account] = menus(html);
    expect(phone).toContain(">Menu</summary>");
    expect(account).toContain('aria-label="Account: Ben Ortiz"');
    expect(account).toMatch(/>BO<\/span>/);
    for (const menu of [phone!, account!]) {
      expect(menu).toMatch(/>Signed in as Ben Ortiz<\/p><p [^>]*>ben@acme\.test<\/p>/);
      expect(menu).toMatch(/<button type="button" title="Theme: System\. Switch to Dark\."/);
      expect(menu).toMatch(/>Sign out<\/button><\/div>(?:<\/div>)?<\/details>$/);
    }
  });

  it("shows an account without a name by its email, once", () => {
    const [, menu] = menus(render({ shell: { ...shell, user: { name: "", email: "lee@acme.test" } } }));
    expect(menu).toMatch(/>LE<\/span>/);
    expect(menu).toContain(">Signed in as lee@acme.test</p>");
    expect(menu!.match(/<p [^>]*>lee@acme\.test<\/p>/g)).toBeNull();
  });

  it("shows the address of projects that share a name, so they stay apart", () => {
    const twins: Shell = { ...shell, workspace: { ...shell.workspace, projects: [{ id: "a", name: "Shop", address: "staging.shop.test" }, { id: "b", name: "Shop", address: "pr-9.shop.test/checkout" }] } };
    const html = nav(render({ shell: twins }));
    expect(html).toContain('title="Shop, staging.shop.test"><span class="block truncate">Shop</span><span class="block truncate text-xs font-normal text-muted">staging.shop.test</span></span>');
    expect(html).toContain('title="Shop, pr-9.shop.test/checkout"><span class="block truncate">Shop</span><span class="block truncate text-xs font-normal text-muted">pr-9.shop.test/checkout</span></span>');
  });

  it("puts the same pages behind a Menu button on a phone, next to the name of the page", () => {
    const html = render({ current: "runs" });
    const [menu] = menus(html);
    expect(html).toMatch(/<div class="[^"]*\blg:hidden\b[^"]*"><a href="\/"[^>]*>.*?>All runs<\/span><details/);
    const pages = (part: string) => [...part.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]);
    expect(pages(nav(menu!))).toEqual(pages(desktop(html)));
    expect(render({ current: { project: "p2" } })).toMatch(/>Globex Store<\/span><details/);
  });

  it("keeps the panel in view on a wide screen and lets its nav scroll on its own", () => {
    const html = render();
    expect(html).toMatch(/<div class="[^"]*\blg:sticky\b[^"]*\blg:top-0\b[^"]*\blg:h-dvh\b/);
    expect(html).toMatch(/<nav aria-label="Workspace" class="[^"]*\blg:overflow-y-auto\b/);
  });

  it("lets a keyboard skip the panel", () => {
    const html = render();
    expect(html).toMatch(/^<div[^>]*><a href="#main" class="sr-only[^"]*focus:not-sr-only[^"]*\bfocus:px-4 focus:py-3">Skip to content<\/a>/);
    expect(html).toMatch(/<main id="main" class=/);
    expect(html).not.toContain("tabindex");
  });

  it("links to the product docs in a new tab, and says so to a screen reader", () => {
    const docs = render().match(/<a [^>]*href="https:\/\/usetrawler\.com\/docs\/"[^>]*>.*?<\/a>/)?.[0] ?? "";
    expect(docs).toMatch(/>Docs</);
    expect(docs).toContain('target="_blank"');
    expect(docs).toMatch(/rel="[^"]*\bnoreferrer\b[^"]*"/);
    expect(docs).toContain('<span aria-hidden="true"> ↗</span>');
    expect(docs).toMatch(/<span class="sr-only[^"]*"> \(opens in a new tab\)<\/span>/);
  });
});

describe("initials", () => {
  it("takes the first letters of two words, or the first two letters of one", () => {
    expect(initials("Acme Labs")).toBe("AL");
    expect(initials("umbrella")).toBe("UM");
    expect(initials("ana.lopez@acme.test")).toBe("AL");
    expect(initials("lee@acme.test")).toBe("LE");
    expect(initials("  ")).toBe("?");
  });

  it("keeps a letter outside the basic plane whole", () => {
    expect(initials("🚀 Rocket Launch")).toBe("🚀R");
    expect(initials("Ana 😀")).toBe("A😀");
    expect(initials("𝒜cme")).toBe("𝒜C");
  });
});

it("a project with a run going carries the run's number and whether it is live or queued, and the others carry none", () => {
  const [first, second] = shell.workspace.projects;
  const html = (live: boolean) => nav(render({ shell: { ...shell, workspace: { ...shell.workspace, projects: [{ ...first!, going: { number: 6, live } }, second!] } } }));
  expect(link(html(true), first!.name)).toContain(">0006 live</span>");
  expect(link(html(false), first!.name)).toContain(">0006 queued</span>");
  expect(link(html(true), second!.name)).not.toMatch(/live|queued/);
});
