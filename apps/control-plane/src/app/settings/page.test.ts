import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  member: null as null | { userId: string; name: string; email: string; orgId: string; orgName: string; role: string },
  key: null as null | { provider: string; hint: string; baseUrl: null; addedBy: string; addedAt: Date },
  members: {} as Record<string, string>,
  lookedUp: [] as Array<[string, string]>,
  tenants: [] as string[],
  listed: [] as string[],
  people: [] as Array<{ id: string; userId: string; role: string; joinedAt: Date; name: string; email: string }>,
  invited: [] as Array<{ id: string; email: string; role: string; expiresAt: Date; addressHasWorkspace: boolean }>,
  actionResult: null as null | Record<string, unknown>,
  budget: null as null | { limitUsd: number; spentUsd: number },
  spent: 0,
  plan: { plan: "free", limits: { projects: 1, runsPerDay: 3, people: 4 } } as { plan: "free" | "team" | "enterprise"; limits: { projects: number; runsPerDay: number; people: number } },
  projects: 1,
  today: 0,
  mcp: { connectionsAllowed: true, runControlAllowed: false },
  mcpOn: true,
  connectionCalls: [] as unknown[][],
  usage: {} as Record<string, unknown>,
  connections: [] as Array<{ id: string; clientName: string; clientHost: string | null; projectId: string | null; runControl: boolean; createdAt: Date; lastUsedAt: Date | null }>,
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useActionState: (_action: unknown, initial: unknown) => [state.actionResult ?? initial, () => {}, false],
  useReducer: (_reducer: unknown, initial: Record<string, unknown>) => [state.actionResult && "sent" in initial ? { ...initial, sent: { change: "invite", before: {} } } : initial, () => {}],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error(`redirect to ${to}`), { to }); } }));
vi.mock("../../server/auth.ts", () => ({
  signedInMember: async () => state.member,
  canManageBilling: (member: { role: string }) => member.role === "owner" || member.role === "admin",
  getAuth: () => ({
    mcp: state.mcpOn ? { pool: {} } : undefined,
    memberEmail: async (orgId: string, userId: string) => {
      state.lookedUp.push([orgId, userId]);
      return state.members[`${orgId}/${userId}`] ?? null;
    },
    workspaceMembers: async (orgId: string) => { state.listed.push(`members:${orgId}`); return state.people; },
    pendingInvitations: async (orgId: string) => { state.listed.push(`invitations:${orgId}`); return state.invited; },
  }),
}));
vi.mock("../../server/shell.ts", () => ({
  shellFor: async (member: { name: string; email: string; orgName: string }) => ({ user: { name: member.name, email: member.email }, workspace: { name: member.orgName, projects: [] } }),
}));
vi.mock("../../server/db.ts", () => ({ getDb: () => ({}) }));
vi.mock("../../server/env.ts", () => ({ readEnv: () => ({ baseURL: "https://app.usetrawler.test" }) }));
vi.mock("../../db/tenancy.ts", () => ({ withOrg: async (_db: unknown, orgId: string, work: (tx: unknown) => unknown) => { state.tenants.push(orgId); return work({}); } }));
vi.mock("../../credentials/credentials.ts", () => ({ modelKeyDetails: async () => state.key }));
vi.mock("../../runs/limits.ts", () => ({ monthlyBudget: async () => state.budget, monthSpent: async () => state.spent }));
vi.mock("../../mcp/connections.ts", () => ({ connectionsOf: async (...args: unknown[]) => { state.connectionCalls.push(args); return state.connections; } }));
vi.mock("../../mcp/limits.ts", () => ({ connectionUsage: async (_tx: unknown, _org: string, id: string) => state.usage[id] ?? null }));
vi.mock("../../mcp/settings.ts", () => ({ mcpSettings: async () => state.mcp }));
vi.mock("../../runs/plans.ts", () => ({ workspacePlan: async () => state.plan, projectsCounted: async () => state.projects, runsToday: async () => state.today }));
vi.mock("../../api-tokens/tokens.ts", () => ({ listApiTokens: async () => [] }));
vi.mock("../../projects/projects.ts", () => ({ listProjects: async () => [{ id: "p-1", name: "Checkout" }] }));
vi.mock("./actions.ts", () => ({
  setMcpAccessAction: async () => ({}), revokeMcpConnectionAction: async () => ({}), setMonthlyBudgetAction: async () => ({}), removeMonthlyBudgetAction: async () => ({}),
  renameWorkspaceAction: async () => ({}), replaceModelKeyAction: async () => ({}), removeModelKeyAction: async () => ({}),
  inviteMemberAction: async () => ({}), revokeInvitationAction: async () => ({}), removeMemberAction: async () => ({}), changeRoleAction: async () => ({}),
}));

const { default: SettingsPage } = await import("./page.tsx");
const open = (section?: string) => SettingsPage(section ? { searchParams: Promise.resolve({ section }) } : undefined);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const owner = { userId: "user-1", name: "Ana", email: "ana@acme.test", orgId: "org-1", orgName: "Acme", role: "owner" };
const addedAt = new Date("2026-09-25T18:50:00.000Z");

beforeEach(() => {
  Object.assign(state, {
    member: owner, key: null, members: { "org-1/user-2": "lee@acme.test" }, lookedUp: [], tenants: [], listed: [], actionResult: null, budget: null, spent: 0,
    plan: { plan: "free", limits: { projects: 1, runsPerDay: 3, people: 4 } }, projects: 1, today: 0, mcp: { connectionsAllowed: true, runControlAllowed: false }, mcpOn: true, usage: {}, connections: [], connectionCalls: [],
    people: [
      { id: "m-1", userId: "user-1", role: "owner", joinedAt: new Date("2026-09-20T10:00:00Z"), name: "Ana", email: "ana@acme.test" },
      { id: "m-2", userId: "user-2", role: "member", joinedAt: new Date("2026-09-21T10:00:00Z"), name: "Lee", email: "lee@acme.test" },
    ],
    invited: [{ id: "inv-1", email: "max@acme.test", role: "admin", expiresAt: new Date("2026-10-03T10:00:00Z"), addressHasWorkspace: false }],
  });
});

test("settings name who added the key among this workspace's members, and mark Settings in the panel as the page you are on", async () => {
  state.key = { provider: "openrouter", hint: "…a1b2", baseUrl: null, addedBy: "user-2", addedAt };
  const html = renderToStaticMarkup(await open("model"));
  expect(text(html)).toContain("Added by lee@acme.test on 2026-09-25 18:50 UTC");
  expect(state.lookedUp).toEqual([["org-1", "user-2"]]);
  expect(html).toMatch(/<a href="\/settings" aria-current="page"[^>]*>.*?Settings/);
  expect(state.tenants).toEqual(["org-1"]);
  expect(renderToStaticMarkup(await open()).match(/<input[^>]*\bname="name"[^>]*>/)?.[0]).toContain('value="Acme"');
  expect(renderToStaticMarkup(await open()).match(/<button[^>]*>Save name<\/button>/)?.[0]).toContain('disabled=""');
});

test("a row of tabs leads to each part of the settings, marking the one open", async () => {
  const html = renderToStaticMarkup(await open());
  expect(text(html)).toContain(" Sign out Settings General ");
  const items = [...(html.match(/<nav aria-label="Settings"[^>]*>.*?<\/nav>/)?.[0] ?? "").matchAll(/<a href="([^"]*)"( aria-current="page")?[^>]*>([^<]*)<\/a>/g)].map((m) => [m[3], m[1], Boolean(m[2])]);
  expect(items).toEqual([
    ["General", "/settings", true], ["Members", "/settings?section=members", false], ["AI key and budget", "/settings?section=model", false], ["Connections", "/settings?section=tokens", false], ["Billing", "/settings?section=billing", false],
  ]);
  expect(renderToStaticMarkup(await open("billing"))).toMatch(/<a href="\/settings\?section=billing" aria-current="page"/);
});

test("each part reads only what it shows, and an unknown part opens General", async () => {
  const general = renderToStaticMarkup(await open("nowhere"));
  expect(general).toContain('id="workspace-heading"');
  expect(general).not.toContain('id="members-heading"');
  expect(general).not.toContain('id="key-heading"');
  expect(state.listed).toEqual([]);
  expect(state.tenants).toEqual([]);
  expect(state.connectionCalls).toEqual([]);
  const members = renderToStaticMarkup(await open("members"));
  expect(members).toContain('id="members-heading"');
  expect(members).not.toContain('id="workspace-heading"');
  expect(state.tenants).toEqual([]);
});

test("a key added by someone who is no longer in this workspace says so, and a workspace without a key looks nobody up", async () => {
  state.key = { provider: "openrouter", hint: "…a1b2", baseUrl: null, addedBy: "user-gone", addedAt };
  expect(text(renderToStaticMarkup(await open("model")))).toContain("Added by a former member on");
  state.key = null;
  state.lookedUp = [];
  renderToStaticMarkup(await open("model"));
  expect(state.lookedUp).toEqual([]);
});

test("a member gets the name and the key to read, with who can change them", async () => {
  state.member = { ...owner, role: "member" };
  state.key = { provider: "openrouter", hint: "…a1b2", baseUrl: null, addedBy: "user-2", addedAt };
  const html = renderToStaticMarkup(await open()) + renderToStaticMarkup(await open("model"));
  expect(text(html)).toContain("Only an owner or admin of this workspace can rename it.");
  expect(text(html)).toContain("Only an owner or admin of this workspace can add or change it.");
  expect(html).not.toContain("<form");
});

test("someone signed out, or no longer in the workspace, is sent to sign in", async () => {
  state.member = null;
  await expect(open()).rejects.toMatchObject({ to: "/sign-in" });
});

test("the members of this workspace and its invitations are listed, marking you, and invitations tell where to sign in", async () => {
  const html = renderToStaticMarkup(await open("members"));
  expect(state.listed.sort()).toEqual(["invitations:org-1", "members:org-1"]);
  expect(text(html)).toContain("Ana (you) ana@acme.test Owner Joined 2026-09-20 10:00 UTC");
  expect(text(html)).toContain("Lee lee@acme.test Member Joined 2026-09-21 10:00 UTC");
  expect(text(html)).toContain("Invited max@acme.test Admin Expires 2026-10-03 10:00 UTC");
  expect(text(html)).not.toContain("can no longer use this invitation");
  state.invited = [{ ...state.invited[0]!, addressHasWorkspace: true }];
  expect(text(renderToStaticMarkup(await open("members")))).toContain("max@acme.test Admin This address has since signed in and belongs to a workspace, so it can no longer use this invitation.");
  state.actionResult = { invited: "new@acme.test" };
  expect(text(renderToStaticMarkup(await open("members")))).toContain("Invited new@acme.test. Ask them to sign in at app.usetrawler.test with this address; no email is sent.");
});

test("the monthly budget shows this month's spend to everyone, and only an owner or admin can change it", async () => {
  state.budget = { limitUsd: 50, spentUsd: 12.4 };
  state.spent = 12.4;
  const month = new Date().toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  const ownerView = text(renderToStaticMarkup(await open("model")));
  expect(ownerView).toContain("Monthly budget When the workspace reaches it");
  expect(ownerView).toContain(`Spent on runs since ${month} 1 (UTC): $12.40 of $50.00`);
  expect(ownerView).toContain("Save budget");
  expect(ownerView).toContain("Remove budget");
  expect(renderToStaticMarkup(await open("model")).match(/<input[^>]*name="monthly"[^>]*>/)?.[0]).toMatch(/type="number"[^>]*value="50.00"/);
  state.member = { ...owner, role: "member" };
  const memberView = text(renderToStaticMarkup(await open("model")));
  expect(memberView).toContain("$12.40 of $50.00");
  expect(memberView).toContain("Only an owner or admin of this workspace can change the budget.");
  expect(memberView).not.toContain("Save budget");
  state.budget = null;
  expect(text(renderToStaticMarkup(await open("model")))).toContain("No budget is set, so only each run's own spending limit holds back what runs spend.".replace("'", "&#x27;"));
});

test("the plan shows what the workspace has used of its limits, and what to do past them", async () => {
  state.today = 2;
  const free = text(renderToStaticMarkup(await open("billing")));
  expect(free).toContain("Billing This workspace is on Free");
  expect(free).toContain("Projects 1 of 1");
  expect(free).not.toContain("demo");
  expect(free).toContain("Hosted runs today (UTC) 2 of 3 Counted when a run starts, including Run again.");
  expect(free).toContain("People in a run 4");
  expect(free).toContain("run the product on your own machine with the local runner, or write to contact@usetrawler.com about the Team plan.");
  state.plan = { plan: "enterprise", limits: { projects: Infinity, runsPerDay: Infinity, people: 12 } };
  const enterprise = text(renderToStaticMarkup(await open("billing")));
  expect(enterprise).toContain("This workspace is on Enterprise");
  expect(enterprise).toContain("1, no limit");
  expect(enterprise).toContain("Trawler sets the plan. Write to contact@usetrawler.com to change it or raise a limit.");
});

test("AI assistant access shows both choices to everyone, and only an owner or admin can change them", async () => {
  const ownerHtml = renderToStaticMarkup(await open("tokens"));
  expect(text(ownerHtml)).toContain("AI assistants Let Claude, Cursor");
  expect(ownerHtml.match(/<input[^>]*name="org"[^>]*>/)?.[0]).toContain('value="org-1"');
  expect(ownerHtml.match(/<input[^>]*name="connections"[^>]*>/)?.[0]).toContain('checked=""');
  expect(ownerHtml.match(/<input[^>]*name="runControl"[^>]*>/)?.[0]).not.toContain('checked=""');
  state.mcp = { connectionsAllowed: false, runControlAllowed: false };
  const off = renderToStaticMarkup(await open("tokens"));
  expect(off.match(/<input[^>]*name="connections"[^>]*>/)?.[0]).not.toContain('checked=""');
  expect(off.match(/<input[^>]*name="runControl"[^>]*>/)?.[0]).toContain("disabled");
  state.member = { ...owner, role: "member" };
  state.mcp = { connectionsAllowed: true, runControlAllowed: true };
  const memberView = text(renderToStaticMarkup(await open("tokens")));
  expect(memberView).toContain("Assistants can connect, and can start and stop runs.");
  expect(memberView).toContain("Only an owner or admin of this workspace can change this.");
  expect(renderToStaticMarkup(await open("tokens"))).not.toContain('name="connections"');
});

test("your connections are listed with who published the client, what it reaches and when it was used, and each can be disconnected", async () => {
  expect(text(renderToStaticMarkup(await open("tokens")))).toContain("No assistant is connected.");
  state.connections = [
    { id: "g-1", clientName: "Claude Code", clientHost: "claude.ai", projectId: "p-1", runControl: false, createdAt: new Date("2026-10-08T10:00:00Z"), lastUsedAt: null },
    { id: "g-2", clientName: "Cursor", clientHost: null, projectId: "p-gone", runControl: true, createdAt: new Date("2026-10-07T10:00:00Z"), lastUsedAt: new Date("2026-10-08T09:00:00Z") },
    { id: "g-3", clientName: "Plain", clientHost: null, projectId: null, runControl: false, createdAt: new Date("2026-10-06T10:00:00Z"), lastUsedAt: null },
  ];
  state.usage = { "g-2": { runsPerDay: 5, spendUsdPerDay: 20, runs: 2, spentUsd: 3.5, nextFreeAt: new Date("2026-10-09T08:00:00Z") } };
  const html = renderToStaticMarkup(await open("tokens"));
  const view = text(html);
  expect(view).toContain("Connected now");
  expect(view).toContain("Last 24 hours: 2 of 5 runs, $3.50 of $20.00 spent, counting the whole spending limit of runs that have not finished.");
  expect(view.match(/Last 24 hours/g)).toHaveLength(1);
  expect(view).toContain("Claude Code , claude.ai Can read only, only Checkout");
  expect(view).toContain("Cursor Can start and stop runs , only a project that no longer exists");
  expect(view).toContain("Plain Can read only, every project");
  expect(view).toContain("never used");
  expect(view.match(/never used/g)).toHaveLength(2);
  expect(view).toMatch(/Cursor Can start and stop runs , only a project that no longer exists, connected [^,]+, last used/);
  expect(view).toContain("These belong to you, not to the workspace.");
  expect(html).toContain('aria-label="Disconnect Claude Code, only Checkout, connected 2026-10-08"');
  expect(html).toContain('aria-label="Disconnect Cursor, only a project that no longer exists, connected 2026-10-07"');
  expect(html).toContain('aria-label="Disconnect Plain, every project, connected 2026-10-06"');
});

test("a member sees and disconnects their own connections too, since a connection acts as them", async () => {
  state.member = { ...owner, role: "member" };
  state.connections = [{ id: "g-1", clientName: "Claude Code", clientHost: null, projectId: "p-1", runControl: false, createdAt: new Date("2026-10-08T10:00:00Z"), lastUsedAt: null }];
  expect(renderToStaticMarkup(await open("tokens"))).toContain('aria-label="Disconnect Claude Code, only Checkout, connected 2026-10-08"');
  expect(state.connectionCalls.at(-1)?.slice(1)).toEqual(["user-1", "org-1", "member"]);
});

test("a deployment without MCP shows neither MCP section", async () => {
  state.mcpOn = false;
  const view = text(renderToStaticMarkup(await open("tokens")));
  expect(view).not.toContain("AI assistants Let Claude, Cursor");
  expect(view).not.toContain("Connected now");
});

test("General also says who you are signed in as and what your role lets you do", async () => {
  const general = text(renderToStaticMarkup(await open()));
  expect(general).toMatch(/You You can rename the workspace .+ Signed in as .+ Role Owner/);
  state.member = { ...owner, role: "member" };
  expect(text(renderToStaticMarkup(await open()))).toMatch(/You An owner or admin manages the members.+ Role Member/);
});

test("a workspace over a plan limit says how far over it is instead of a count that reads backwards", async () => {
  const { WorkspacePlan } = await import("./workspace-plan.tsx");
  const plan = { plan: "free" as const, limits: { projects: 1, runsPerDay: 3, people: 4 } };
  const html = text(renderToStaticMarkup(createElement(WorkspacePlan, { plan, projects: 4, runsToday: 0 })));
  expect(html).toContain("Projects 4, over the 1 this plan includes");
  expect(html).not.toContain("4 of 1");
});
