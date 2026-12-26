"use client";
import { sectionTitle, warnNote } from "../../../components/controls.ts";
import type { RunSummary } from "../../../runs/runs.ts";
import { DocsLink } from "../../../components/docs-link.tsx";

function readablePath(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

export function BotProtectionNotice({ met }: { met: NonNullable<RunSummary["botProtection"]> }) {
  const where = URL.canParse(met.url) ? readablePath(new URL(met.url).pathname) : null;
  return (
    <section aria-labelledby="bot-protection" className={`mt-6 flex max-w-[760px] flex-col gap-2 ${warnNote}`}>
      <h2 id="bot-protection" className={sectionTitle}>{met.kind === "captcha" ? "A captcha stopped a second try" : "Bot protection stopped Trawler"}</h2>
      {met.kind === "captcha" ? (
        <>
          <p className="text-sm">{met.vendor} guards a form{where && <> at <span className="font-mono break-all">{where}</span></>}. Trawler&apos;s browser does not load captchas, so the second try could not send the form or check its report, and that report is not confirmed.</p>
          <p className="text-sm">To let Trawler send the form, turn the captcha off for this staging copy.</p>
        </>
      ) : (
        <>
          <p className="text-sm">{met.vendor}&apos;s bot protection blocked Trawler&apos;s browser{where && <> at <span className="font-mono break-all">{where}</span></>}. It stops automated browsers, so what lies behind it could not be tried, and it is not reported as a defect.</p>
          <p className="text-sm">To let Trawler through, turn the check off for this staging copy, or run the project with the local runner, which can send a header that a rule in {met.vendor} lets past.</p>
        </>
      )}
      <DocsLink page="docs/reference/troubleshooting/#bot-protection-stopped-trawler" className="text-sm underline">How to let Trawler through</DocsLink>
    </section>
  );
}

export function BrowserFailuresNotice({ failures }: { failures: RunSummary["browserFailures"] }) {
  return (
    <section aria-labelledby="browser-failures" className={`mt-6 flex max-w-[760px] flex-col gap-2 ${warnNote}`}>
      <h2 id="browser-failures" className={sectionTitle}>The browser could not load parts of the product</h2>
      <p className="text-sm">Trawler&apos;s browser itself failed or blocked requests to these addresses, so parts of the product may not have worked in this run. Errors like these often come from where the product runs rather than from the product itself, so check defects about missing or broken parts against them before acting on them.</p>
      <ul className="flex flex-col gap-1 text-sm">
        {failures.map((f) => <li key={`${f.origin} ${f.cause}`} className="break-all"><span className="font-mono">{f.origin}</span> <span className="text-muted">·</span> <span className="font-mono">{f.cause}</span></li>)}
      </ul>
      <DocsLink page="docs/reference/troubleshooting/#the-browser-could-not-load-parts-of-the-product" className="text-sm underline">What causes it and how to fix it</DocsLink>
    </section>
  );
}
