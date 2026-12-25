import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "owner" as string | null, fails: null as Error | null, deleted: [] as unknown[][], revalidated: [] as string[], logged: [] as string[] }));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void state.revalidated.push(path) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../../../server/auth.ts", () => ({
  signedInMember: async () => (state.role ? { userId: "u-1", orgId: "org-1", email: "a@acme.test", orgName: "Acme", role: state.role } : null),
  canManageBilling: (member: { role: string }) => member.role !== "member",
}));
vi.mock("../../../../server/db.ts", () => ({ getDb: () => ({}) }));
vi.mock("../../../../server/log.ts", () => ({ logError: async (message: string) => void state.logged.push(message) }));
vi.mock("../../../../db/tenancy.ts", () => ({ withOrg: async (_db: unknown, _orgId: string, work: (tx: unknown) => unknown) => work({}) }));
vi.mock("../../../../projects/delete-project.ts", async (original) => ({
  ...(await original<typeof import("../../../../projects/delete-project.ts")>()),
  deleteProject: async (...args: unknown[]) => {
    if (state.fails) throw state.fails;
    state.deleted.push(args.slice(1));
  },
}));

const { deleteProjectAction } = await import("./delete-action.ts");
const { ProjectBusy } = await import("../../../../projects/delete-project.ts");
const { ProjectNotFound } = await import("../../../../projects/projects.ts");
const PROJECT = "0f8fad5b-d9cb-469f-a165-70867728950e";

beforeEach(() => Object.assign(state, { role: "owner", fails: null, deleted: [], revalidated: [], logged: [] }));

test("an owner deletes a project of their workspace and lands on the Overview", async () => {
  await expect(deleteProjectAction(PROJECT)).rejects.toThrow("redirect /");
  expect(state.deleted).toEqual([["org-1", PROJECT]]);
  expect(state.revalidated).toEqual(["/"]);
});

test("a member, a stranger and a malformed id delete nothing", async () => {
  state.role = "member";
  expect(await deleteProjectAction(PROJECT)).toEqual({ error: "Only an owner or admin of this workspace can delete a project." });
  state.role = null;
  expect(await deleteProjectAction(PROJECT)).toEqual({ error: "Sign in again." });
  state.role = "owner";
  expect(await deleteProjectAction("nope")).toEqual({ error: "This project was not found." });
  expect(state.deleted).toEqual([]);
});

test("a run that is still working is named, and nothing is logged as a failure", async () => {
  state.fails = new ProjectBusy({ id: "r", number: 12 }, true);
  expect(await deleteProjectAction(PROJECT)).toEqual({ error: "is still going. Stop it or let it finish, then delete the project.", run: { number: 12 } });
  state.fails = new ProjectBusy({ id: "r", number: 12 }, false);
  expect(await deleteProjectAction(PROJECT)).toEqual({ error: "is still finishing its last work. Try again in a few minutes.", run: { number: 12 } });
  state.fails = new ProjectNotFound();
  expect(await deleteProjectAction(PROJECT)).toEqual({ error: "This project was not found." });
  expect(state.logged).toEqual([]);
});

test("an unexpected failure is logged and answered with a retry", async () => {
  state.fails = new Error("connection lost");
  expect(await deleteProjectAction(PROJECT)).toEqual({ error: "The project could not be deleted. Try again." });
  expect(state.logged).toEqual(["a project could not be deleted"]);
});
