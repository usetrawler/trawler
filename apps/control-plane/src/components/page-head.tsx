import type { ReactNode } from "react";
import { display, lead, pageTitle, primaryButton } from "./controls.ts";

export function PageHead({ eyebrow, title, subtitle, action, conclusion = false, flush = false, children }: { eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode; action?: ReactNode; conclusion?: boolean; flush?: boolean; children?: ReactNode }) {
  return (
    <div className={flush ? "" : "mb-10"}>
      {eyebrow && <div className="mb-5 text-sm wrap-anywhere text-muted">{eyebrow}</div>}
      <div className="flex flex-col items-start gap-4 md:min-h-11 md:flex-row md:justify-between md:gap-10">
        <div className="min-w-0">
          <h1 className={conclusion ? display : pageTitle}>{title}</h1>
          {subtitle && <div className={`mt-3.5 ${lead}`}>{subtitle}</div>}
        </div>
        {action && <div className={`flex shrink-0 flex-wrap items-center gap-2.5 ${conclusion ? "md:pt-1.5" : ""}`}>{action}</div>}
      </div>
      {children}
    </div>
  );
}

export function PrimaryLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} className={primaryButton}>{children}</a>;
}
