import { mutedLink } from "./controls.ts";
import { DocsLink } from "./docs-link.tsx";

export function LegalLinks({ lead }: { lead: string }) {
  return (
    <p className="text-sm text-muted">
      {lead} the <DocsLink page="terms/" className={mutedLink}>Terms</DocsLink> and the <DocsLink page="privacy/" className={mutedLink}>Privacy notice</DocsLink>.
    </p>
  );
}
