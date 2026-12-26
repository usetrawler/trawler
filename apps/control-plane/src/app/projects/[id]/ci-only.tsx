"use client";
import { useActionState } from "react";
import { checkbox, errorNote, primaryButton, secondaryButton } from "../../../components/controls.ts";
import { LocalTime } from "../../../components/local-time.tsx";
import { confirmTestingAction } from "./actions.ts";

const CI_DOCS = "https://usetrawler.com/docs/ci/overview/";

export function CiOnlyPanel({ projectId, projectName, host, confirmedAt, changeHref }: { projectId: string; projectName: string; host: string; confirmedAt: string | null; changeHref?: string }) {
  const [state, action, pending] = useActionState(confirmTestingAction.bind(null, projectId), {});
  const confirmed = confirmedAt !== null || state.done === true;
  const change = changeHref && <a href={changeHref} className={secondaryButton}>Change the plan</a>;
  return (
    <form action={action} id="start" aria-label={`Runs of ${projectName}`} className="flex flex-col gap-4 border-t border-line pt-[22px]">
      <p className="max-w-[68ch]">
        {host} is on a private network, so Trawler&apos;s hosted runners cannot reach it. Its runs start from your CI job, with a runner in that job (<a href={CI_DOCS} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-muted">Trawler in CI</a>).
      </p>
      {confirmed ? (
        <>
          <p className="text-sm text-muted">Confirmed{confirmedAt ? <> on <LocalTime iso={new Date(confirmedAt).toISOString()} /></> : ""}: this address may be tested and holds no real people&apos;s data. Runs from CI can start.</p>
          {change && <div>{change}</div>}
        </>
      ) : (
        <>
          <label className="flex cursor-pointer items-start gap-3 py-1.5">
            <input type="checkbox" name="authorised" required className={checkbox} />
            <span>I&apos;m allowed to test this address, and it holds no real people&apos;s data.</span>
          </label>
          {state.error && <p role="alert" className={errorNote}>{state.error}</p>}
          <div className="flex flex-wrap gap-2.5">
            <button type="submit" disabled={pending} className={primaryButton}>
              Allow runs from CI
            </button>
            {change}
          </div>
        </>
      )}
    </form>
  );
}
