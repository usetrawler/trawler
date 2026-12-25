import { createElement } from "react";
import { RunBreadcrumb } from "../../../components/run-breadcrumb.tsx";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

type Member = { userId: string; name: string; email: string; orgId: string; orgName: string; role: string };
const state = vi.hoisted(() => ({ access: { signedIn: false } as unknown, asked: [] as Array<[string | null, string]>, shells: [] as unknown[], beta: undefined as string[] | undefined, live: [] as Array<Record<string, unknown>> }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "session=ana" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error(`redirect to ${to}`), { to }); },
  permanentRedirect: (to: string) => { throw Object.assign(new Error(`permanent redirect to ${to}`), { permanentlyTo: to }); },
  notFound: () => { throw Object.assign(new Error("not found"), { notFound: true }); },
}));
vi.mock("../../../server/runs.ts", () => ({ runFor: async (headers: Headers, id: string) => { state.asked.push([headers.get("cookie"), id]); return state.access; } }));
vi.mock("../../../server/shell.ts", () => ({
  shellFor: async (member: Member) => {
    state.shells.push(member);
    return { user: { name: member.name, email: member.email }, workspace: { name: member.orgName, projects: [{ id: "p1", name: "Acme", address: "app.acme.test" }] } };
  },
}));
vi.mock("../../../runs/report.ts", () => ({ runView: () => ({}) }));
vi.mock("./run-live.tsx", () => ({ RunLive: (props: Record<string, unknown>) => { state.live.push(props); return createElement(RunBreadcrumb, { project: props.project as { id: string; name: string }, number: 17 }); } }));
vi.mock("../../../server/env.ts", () => ({ readEnv: () => (state.beta ? { betaEmails: state.beta } : {}) }));

const { default: RunPage } = await import("./page.tsx");
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const open = (id = "0017") => RunPage({ params: Promise.resolve({ id }) });
const member: Member = { userId: "u1", name: "Ana Lopez", email: "ana@acme.test", orgId: "org-1", orgName: "Acme workspace", role: "member" };

beforeEach(() => {
  state.access = { signedIn: false };
  state.asked = [];
  state.shells = [];
  state.beta = undefined;
  state.live = [];
});

test("a visitor who is not signed in, or no longer belongs to the workspace, is sent to sign in", async () => {
  await expect(open()).rejects.toMatchObject({ to: "/sign-in" });
  expect(state.asked).toEqual([["session=ana", "0017"]]);
  expect(state.shells).toEqual([]);
});

test("a run that is not in the member's workspace is not found", async () => {
  state.access = { signedIn: true, member, run: null };
  await expect(open()).rejects.toMatchObject({ notFound: true });
  expect(state.shells).toEqual([]);
});

test("a run's page marks its project in the nav as the section it belongs to, inside its workspace's shell", async () => {
  state.access = { signedIn: true, member, run: { id: ID, projectId: "p1", number: 17 } };
  const html = renderToStaticMarkup(await open());
  const marked = html.match(/<a [^>]*aria-current="[^"]*"[^>]*>/g) ?? [];
  expect(marked).toHaveLength(2);
  for (const link of marked) expect(link).toMatch(/^<a href="\/projects\/p1\/overview" aria-current="true"/);
  expect(state.shells).toEqual([member]);
  expect(html).toContain(">Acme workspace</span>");
  expect(html).toContain(">Ana Lopez</span>");
});

test("a run's page leads back to its project and the project's runs, without the setup steps", async () => {
  state.access = { signedIn: true, member, run: { id: ID, projectId: "p1", number: 17 } };
  const html = renderToStaticMarkup(await open());
  const crumbs = html.match(/<nav aria-label="Breadcrumb".*?<\/nav>/)?.[0] ?? "";
  expect(crumbs).toMatch(/<a href="\/projects\/p1\/overview"[^>]*>Acme<\/a>.*<a href="\/projects\/p1\/runs"[^>]*>Runs<\/a>.*<li aria-current="page"[^>]*>Run 0017<\/li>/);
  expect(html).not.toContain('aria-label="Progress"');
});

test("a run's page takes the shell's full content width, like every other page", async () => {
  state.access = { signedIn: true, member, run: { id: ID, projectId: "p1", number: 17 } };
  const html = renderToStaticMarkup(await open());
  expect(html).toMatch(/<div class="w-full max-w-\[1240px\]"><nav aria-label="Breadcrumb"/);
});

test("a run asked for by its id or by its number without the padding moves for good to its padded number, and a number the workspace does not have is not found", async () => {
  state.access = { signedIn: true, member, run: { id: ID, projectId: "p1", number: 17 } };
  await expect(open(ID)).rejects.toMatchObject({ permanentlyTo: "/runs/0017" });
  await expect(open("17")).rejects.toMatchObject({ permanentlyTo: "/runs/0017" });
  expect(state.asked).toEqual([["session=ana", ID], ["session=ana", "17"]]);
  state.access = { signedIn: true, member, run: null };
  await expect(open("0018")).rejects.toMatchObject({ notFound: true });
  expect(state.shells).toEqual([]);
});

test("while the beta list is set, the run page tells an account outside it, and not one on it, or anyone without a list", async () => {
  state.access = { signedIn: true, member, run: { id: ID, projectId: "p1", number: 17 } };
  state.beta = ["lee@acme.test"];
  renderToStaticMarkup(await open("0017"));
  state.beta = ["lee@acme.test", "ana@acme.test"];
  renderToStaticMarkup(await open("0017"));
  state.beta = undefined;
  renderToStaticMarkup(await open("0017"));
  expect(state.live.map((p) => p.closedBeta)).toEqual(["Hosted runs are in private beta. Write to contact@usetrawler.com to get access.", undefined, undefined]);
});
