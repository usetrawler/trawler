import { pageTitle, textButton } from "../../components/controls.ts";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { BrandMark } from "../../components/brand-mark.tsx";
import { SignOutButton } from "../../components/sign-out-button.tsx";
import { ThemeToggle } from "../../components/theme-toggle.tsx";
import { getAuth, signedInPerson } from "../../server/auth.ts";
import { WorkspaceChoice } from "./choice.tsx";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Choose your workspace" };

export default async function WelcomePage() {
  const person = await signedInPerson(await headers());
  if (!person) redirect("/sign-in");
  if ("member" in person) redirect("/");
  const { newcomer } = person;
  const invitations = await getAuth().invitationsFor(newcomer);
  const rows = invitations.map(({ id, orgName, role, inviterName, inviterEmail, inviterEmailVerified }) => ({ id, orgName, role, inviterName, inviterEmail, inviterEmailVerified }));
  return (
    <div className="min-h-dvh">
      <header className="flex min-h-16 items-center justify-between gap-4 border-b border-line px-4 md:px-8">
        <p className="flex items-center gap-2 text-lg font-semibold tracking-tight"><BrandMark />trawler</p>
        <div className="flex items-center gap-4">
          <SignOutButton className={`${textButton} min-h-11 shrink-0`} />
          <ThemeToggle className="grid size-11 shrink-0 place-items-center rounded-md border border-line bg-panel text-ink hover:border-ink" />
        </div>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-12 md:py-16">
        <p className="flex min-w-0 flex-wrap gap-x-1.5 text-sm text-muted">Signed in as<span className="min-w-0 wrap-anywhere text-ink">{newcomer.email}</span></p>
        <h1 className={pageTitle}>{rows.length === 0 ? "Your invitation is no longer open." : rows.length === 1 ? "You were invited to a workspace." : `You were invited to ${rows.length} workspaces.`}</h1>
        <p className="max-w-xl text-muted">
          {rows.length === 0
            ? "It was revoked, it expired or it was already used. Ask for a new one, or start your own workspace."
            : `Join only a workspace you know. What you add there belongs to it: everyone in it sees your projects and test accounts, and its runs are paid with the AI key it holds.${rows.length > 1 ? " Joining one withdraws the other invitations." : ""}`}
        </p>
        <WorkspaceChoice invitations={rows} />
      </main>
    </div>
  );
}
