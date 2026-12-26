import type { ReactNode, Ref } from "react";
import { heading, panel } from "./styles.ts";

export function SettingsSection({ id, title, about, headingRef, children }: { id: string; title: string; about?: ReactNode; headingRef?: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={panel}>
      <div className="min-w-0">
        <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={heading}>{title}</h2>
        {about && <div className="mt-2 flex max-w-[62ch] flex-col gap-2 text-muted">{about}</div>}
      </div>
      <div className="flex max-w-3xl min-w-0 flex-col gap-4">{children}</div>
    </section>
  );
}
