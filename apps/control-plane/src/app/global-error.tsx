"use client";

import * as Sentry from "@sentry/nextjs";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useEffect } from "react";
import { pageTitle, primaryButton } from "../components/controls.ts";
import { ThemeScript } from "../components/theme-toggle.tsx";
import { UPDATED_SINCE_OPENED } from "../components/updated-since-opened.ts";
import "./globals.css";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const updated = unstable_isUnrecognizedActionError(error);
  useEffect(() => {
    if (!error.digest && !updated) Sentry.captureException(error);
  }, [error, updated]);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <title>{updated ? "Page updated · Trawler" : "Something went wrong · Trawler"}</title>
        <ThemeScript />
      </head>
      <body className="min-h-dvh bg-paper font-sans text-ink antialiased">
        <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4">
          <h1 className={pageTitle}>{updated ? UPDATED_SINCE_OPENED : "Something went wrong."}</h1>
          <p className="text-muted">{updated ? "Reload the page to carry on." : "This page could not be shown. Runs that are going keep going."}</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <button type="button" onClick={updated ? () => window.location.reload() : reset} className={primaryButton}>
              {updated ? "Reload the page" : "Try again"}
            </button>
            {!updated && <a href="/" className="text-sm underline underline-offset-4 hover:text-muted">Open the overview</a>}
          </div>
        </main>
      </body>
    </html>
  );
}
