import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

type Member = { userId: string; name: string; email: string; orgId: string; orgName: string; role: string };
const state = vi.hoisted(() => ({ member: null as { userId: string; name: string; email: string; orgId: string; orgName: string; role: string } | null, shells: [] as string[], free: true, limit: null as null | { plan: { plan: "free" | "team" | "enterprise"; limits: { projects: number; runsPerDay: number; people: number } }; projects: number } }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "session=ana" }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error(`redirect to ${to}`), { to }); } }));
vi.mock("../../server/auth.ts", () => ({
  signedInMember: async (headers: Headers) => (headers.get("cookie") === "session=ana" ? state.member : null),
}));
vi.mock("../../server/shell.ts", () => ({
  shellFor: async (member: Member) => {
    state.shells.push(member.orgId);
    return { user: { name: member.name, email: member.email }, workspace: { name: member.orgName, projects: [] } };
  },
}));
vi.mock("../../server/db.ts", () => ({ getDb: () => ({}) }));
vi.mock("../../db/tenancy.ts", () => ({ withOrg: async (_db: unknown, _org: string, work: (tx: unknown) => Promise<unknown>) => work({}) }));
vi.mock("../../runs/plans.ts", () => ({ projectLimitReached: async () => state.limit }));
vi.mock("../../runs/runs.ts", () => ({ firstRunOnUsLeft: async () => state.free }));
vi.mock("../../server/env.ts", () => ({ readEnv: () => ({ setup: {} }) }));
vi.mock("./setup-wizard.tsx", () => ({ SetupWizard: ({ example, firstRunFree }: { example: unknown; firstRunFree: boolean }) => [firstRunFree ? "free" : "paid", example] }));

const { default: NewProjectPage } = await import("./page.tsx");

beforeEach(() => {
  state.member = { userId: "u1", name: "Ana", email: "ana@acme.test", orgId: "org-1", orgName: "Acme workspace", role: "member" };
  state.shells = [];
  state.limit = null;
  state.free = true;
});

test("a visitor who is not signed in, or no longer belongs to any workspace, is sent to sign in", async () => {
  state.member = null;
  await expect(NewProjectPage()).rejects.toMatchObject({ to: "/sign-in" });
  expect(state.shells).toEqual([]);
});

test("the new project page is marked as the one the person is on, with the nav of the signed-in workspace", async () => {
  const html = renderToStaticMarkup(await NewProjectPage());
  expect(html).toContain(">Acme workspace</span>");
  expect(html).toMatch(/<a href="\/new" aria-current="page"[^>]*>(?:(?!<\/a>).)*Add a project<\/span><\/span><\/a>/);
  expect(state.shells).toEqual(["org-1"]);
  expect(html).toMatch(/<main[^>]*>.*free.*A real find in Recurro, our demo app, recreated in English\..*The instalments filter hides the fridge instalment/);
  state.free = false;
  expect(renderToStaticMarkup(await NewProjectPage())).toMatch(/<main[^>]*>.*paid/);
  expect(html).not.toContain('aria-label="Progress"');
});

test("Sign out sits in the Menu on a phone and in the account menu under the nav on wider screens, once each", async () => {
  const html = renderToStaticMarkup(await NewProjectPage());
  const [phone, wide] = html.match(/<details class="[^"]*">.*?<\/details>/g) ?? [];
  expect(phone).toContain(">Menu</summary>");
  expect(wide).toContain('aria-label="Account: ');
  expect(html.indexOf(wide!)).toBeGreaterThan(html.lastIndexOf("</nav>"));
  for (const menu of [phone!, wide!]) expect(menu.match(/>Sign out</g)).toHaveLength(1);
  expect(html.match(/>Sign out</g)).toHaveLength(2);
});

test("a workspace at its plan's project limit is told so, with what to do, instead of the setup", async () => {
  state.limit = { plan: { plan: "free", limits: { projects: 1, runsPerDay: 3, people: 4 } }, projects: 2 };
  const html = renderToStaticMarkup(await NewProjectPage());
  expect(html).toContain("This workspace has reached its project limit.");
  expect(html).toContain("The Free plan includes 1 project, and this workspace has 2 projects already.");
  expect(html).toMatch(/<a [^>]*href="\/"[^>]*>Go to Overview<\/a>/);
  expect(html).not.toContain("Paste a real product");
});
