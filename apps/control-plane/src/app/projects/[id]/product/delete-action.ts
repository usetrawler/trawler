"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { withOrg } from "../../../../db/tenancy.ts";
import { deleteProject, ProjectBusy } from "../../../../projects/delete-project.ts";
import { ProjectNotFound } from "../../../../projects/projects.ts";
import { canManageBilling, signedInMember } from "../../../../server/auth.ts";
import { getDb } from "../../../../server/db.ts";
import { logError } from "../../../../server/log.ts";

export interface DeleteState {
  error: string;
  run?: { number: number };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function deleteProjectAction(projectId: string): Promise<DeleteState> {
  const member = await signedInMember(await headers());
  if (!member) return { error: "Sign in again." };
  if (!canManageBilling(member)) return { error: "Only an owner or admin of this workspace can delete a project." };
  if (typeof projectId !== "string" || !UUID.test(projectId)) return { error: "This project was not found." };
  try {
    await withOrg(getDb(), member.orgId, (tx) => deleteProject(tx, member.orgId, projectId));
  } catch (err) {
    if (err instanceof ProjectNotFound) return { error: "This project was not found." };
    if (err instanceof ProjectBusy) return { error: err.live ? "is still going. Stop it or let it finish, then delete the project." : "is still finishing its last work. Try again in a few minutes.", run: { number: err.run.number } };
    await logError("a project could not be deleted", { orgId: member.orgId, projectId, err });
    return { error: "The project could not be deleted. Try again." };
  }
  revalidatePath("/", "layout");
  redirect("/");
}
