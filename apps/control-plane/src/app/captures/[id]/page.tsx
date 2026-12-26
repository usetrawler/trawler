import { pageTitle } from "../../../components/controls.ts";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { screenCapture } from "../../../artifacts/artifacts.ts";
import { AppShell } from "../../../components/app-shell.tsx";
import { findingAnchor } from "../../../runs/finding-anchor.ts";
import { runPath, runTitle } from "../../../runs/status.ts";
import { signedInMember } from "../../../server/auth.ts";
import { getDb } from "../../../server/db.ts";
import { shellFor } from "../../../server/shell.ts";
import { capturePageTitle } from "../../../server/titles.ts";

export const dynamic = "force-dynamic";

const crumb = "-my-2 inline-block break-words py-2 underline-offset-4 hover:text-ink hover:underline focus-visible:underline";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return capturePageTitle(await headers(), id);
}

export default async function CapturePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const member = await signedInMember(await headers());
  if (!member) redirect("/sign-in");
  const capture = await screenCapture(getDb(), member.orgId, id);
  if (!capture) notFound();
  const shell = await shellFor(member);
  const project = shell.workspace.projects.find((p) => p.id === capture.projectId);
  const title = capture.findingTitle ?? "Screen capture";
  const run = `${runPath(capture.runNumber)}${capture.findingKey ? `#${findingAnchor(capture.findingKey)}` : ""}`;
  return (
    <AppShell shell={shell} current={{ project: capture.projectId }} parent>
      <nav aria-label="Breadcrumb" className="mb-5">
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          {project && <><li className="min-w-0"><a href={`/projects/${project.id}/overview`} className={crumb}>{project.name}</a></li><li aria-hidden>/</li></>}
          <li><a href={run} className={crumb}>{runTitle(capture.runNumber)}</a></li>
          <li aria-hidden>/</li>
          <li aria-current="page" className="font-semibold text-ink">Screen capture</li>
        </ol>
      </nav>
      <h1 className={pageTitle}>{title}</h1>
      <p className="mt-2 text-muted">{capture.replay ? "The page where the second try ended." : "The page when it was reported."}</p>
      <a href={`/api/artifacts/${capture.id}`} target="_blank" rel="noreferrer" tabIndex={-1} className="mt-6 block max-w-[1282px]">
        <img
          src={`/api/artifacts/${capture.id}`}
          alt={capture.replay ? `The page where the second try of “${title}” ended` : `The page when “${title}” was reported`}
          width={1280}
          height={720}
          className="block h-auto w-full rounded-md border border-line"
        />
        <span className="sr-only"> (opens the original in a new tab)</span>
      </a>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <span>Passwords and other secrets are blacked out in screen captures.</span>
        <a href={`/api/artifacts/${capture.id}`} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-4 hover:text-muted">
          Open the original, 1280 × 720<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>
    </AppShell>
  );
}
