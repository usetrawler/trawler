"use client";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { dangerButton, errorNote, secondaryButton, sectionTitle } from "../../../../components/controls.ts";
import { updatedSinceOpened } from "../../../../components/updated-since-opened.ts";
import { runPath, runTitle } from "../../../../runs/status.ts";
import { deleteProjectAction, type DeleteState } from "./delete-action.ts";

export function DeleteProject({ projectId, name, allowed }: { projectId: string; name: string; allowed: boolean }) {
  const [asking, setAsking] = useState(false);
  const [refusal, setRefusal] = useState<DeleteState | null>(null);
  const [pending, start] = useTransition();
  const keep = useRef<HTMLButtonElement>(null);
  const ask = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);

  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (returning.current) ask.current?.focus();
    returning.current = asking;
  }, [asking]);

  const close = () => {
    if (pending) return;
    setAsking(false);
    setRefusal(null);
  };
  const remove = () => {
    if (pending) return;
    start(async () => {
      const outcome = await deleteProjectAction(projectId).catch((err: unknown) => {
        if (!unstable_isUnrecognizedActionError(err)) throw err;
        return { error: updatedSinceOpened("Reload the page to delete the project.") };
      });
      setRefusal(outcome ?? null);
    });
  };

  return (
    <section aria-labelledby="delete-project" className="flex flex-col items-start gap-3">
      <h2 id="delete-project" className={sectionTitle}>Delete project</h2>
      {!allowed ? (
        <p className="text-sm text-muted">An owner or admin of this workspace can delete this project.</p>
      ) : !asking ? (
        <>
          <p className="text-sm text-muted">Removes the project with everything in it and frees its place in your plan.</p>
          <button type="button" ref={ask} onClick={() => setAsking(true)} className={secondaryButton}>Delete project</button>
        </>
      ) : (
        <div role="group" aria-labelledby="delete-confirm" onKeyDown={(e) => { if (e.key === "Escape") close(); }} className="flex flex-col items-start gap-3">
          <p id="delete-confirm" className="text-sm break-words">Delete <strong className="font-medium">{name}</strong>? Its plans, people, test accounts, runs, findings and screen captures are deleted for good, and CI tokens and assistants tied to it stop working. This cannot be undone. Runs started today still count towards your daily limit.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" aria-describedby="delete-confirm" aria-disabled={pending || undefined} onClick={remove} className={`${dangerButton} aria-disabled:cursor-wait`}>{pending ? "Deleting…" : "Delete for good"}</button>
            <button type="button" ref={keep} aria-disabled={pending || undefined} onClick={close} className="min-h-11 px-3 text-sm text-muted hover:text-ink aria-disabled:cursor-wait aria-disabled:opacity-60">Keep it</button>
          </div>
          {refusal && <p role="alert" className={errorNote}>{refusal.run && <><a href={runPath(refusal.run.number)} className="underline underline-offset-4">{runTitle(refusal.run.number)}</a> </>}{refusal.error}</p>}
        </div>
      )}
    </section>
  );
}
