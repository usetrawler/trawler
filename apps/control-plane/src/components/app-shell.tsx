import type { ReactNode } from "react";
import { runNumber } from "../runs/status.ts";
import type { Shell } from "../server/shell.ts";
import { BrandMark } from "./brand-mark.tsx";
import { DocsLink } from "./docs-link.tsx";
import { Icon } from "./icon.tsx";
import { initials } from "./initials.ts";
import { Menu } from "./menu.tsx";
import { SignOutButton } from "./sign-out-button.tsx";
import { ThemeToggle } from "./theme-toggle.tsx";

export type ShellPage = "overview" | "findings" | "runs" | "new" | "settings" | { project: string };

const PAGE_NAME = { overview: "Overview", findings: "Open defects", runs: "All runs", new: "Add a project", settings: "Settings" } as const;

const same = (current: ShellPage | undefined, page: ShellPage) =>
  typeof page === "string" ? current === page : typeof current === "object" && current.project === page.project;

const row = "flex min-h-10 max-lg:min-h-[46px] w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-sm max-lg:text-base -outline-offset-2";
const quietRow = `${row} text-muted hover:bg-soft hover:text-ink`;

function NavItem({ href, label, detail, end, active, parent }: { href: string; label: string; detail?: string | null; end?: ReactNode; active: boolean; parent: boolean }) {
  return (
    <li>
      <a href={href} aria-current={active ? (parent ? "true" : "page") : undefined} className={active ? `${row} bg-soft font-semibold text-ink` : quietRow}>
        <span className="min-w-0" title={detail ? `${label}, ${detail}` : label}>
          <span className="block truncate">{label}</span>
          {detail && <span className="block truncate text-xs font-normal text-muted">{detail}</span>}
        </span>
        {end}
      </a>
    </li>
  );
}

function Nav({ shell, current, parent, headingId }: { shell: Shell; current?: ShellPage; parent: boolean; headingId: string }) {
  const { projects, openDefects = 0 } = shell.workspace;
  const shared = (name: string) => projects.filter((p) => p.name === name).length > 1;
  const page = (href: string, key: keyof typeof PAGE_NAME, end?: ReactNode) => <NavItem href={href} label={PAGE_NAME[key]} end={end} active={same(current, key)} parent={parent} />;
  return (
    <nav aria-label="Workspace" className="flex flex-col lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
      <ul>
        {page("/", "overview")}
        {page("/findings", "findings", openDefects > 0 && <span className="ml-auto shrink-0 font-medium text-ink">{openDefects}</span>)}
        {page("/runs", "runs")}
      </ul>
      <p id={headingId} className="px-3 pt-5 pb-1.5 text-xs text-muted">Projects</p>
      <ul aria-labelledby={headingId}>
        {projects.map((p) => (
          <NavItem key={p.id} href={`/projects/${p.id}/overview`} label={p.name} detail={shared(p.name) ? p.address : null} active={same(current, { project: p.id })} parent={parent}
            end={p.going && <span className="ml-auto shrink-0 text-xs font-normal text-muted">{runNumber(p.going.number)} {p.going.live ? "live" : "queued"}</span>} />
        ))}
        {page("/new", "new")}
      </ul>
      <ul className="mt-5 lg:mt-auto lg:pt-5">
        {page("/settings", "settings")}
        <li><DocsLink className={quietRow}>Docs</DocsLink></li>
      </ul>
    </nav>
  );
}

function SignedInAs({ user }: { user: Shell["user"] }) {
  return (
    <div className="px-3 pt-1.5 pb-2">
      <p className="truncate text-sm font-medium">Signed in as {user.name || user.email}</p>
      {user.name && <p className="truncate text-xs text-muted">{user.email}</p>}
    </div>
  );
}

function AccountMenu({ user }: { user: Shell["user"] }) {
  const who = user.name || user.email;
  return (
    <Menu className="group relative shrink-0">
      <summary aria-label={`Account: ${who}`} className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 rounded-md px-3 hover:bg-soft [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-xs font-medium text-paper">{initials(who)}</span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={who}>{who}</span>
        <Icon name="chevrons" className="size-4 text-muted" />
      </summary>
      <div className="absolute bottom-full left-0 z-30 mb-1 w-full rounded-card border border-line bg-panel p-1.5 shadow-[0_18px_50px_rgb(0_0_0/0.22)]">
        <SignedInAs user={user} />
        <ThemeToggle withLabel className={quietRow} />
        <SignOutButton icon className={quietRow} />
      </div>
    </Menu>
  );
}

function Brand({ workspace, className = "" }: { workspace?: string; className?: string }) {
  return (
    <a href="/" className={`flex min-w-0 items-center gap-2.5 ${className}`}>
      <BrandMark className="size-6 shrink-0" />
      <span className="min-w-0">
        <span className="block truncate text-base font-semibold tracking-tight">trawler</span>
        {workspace && <span className="block truncate text-xs text-muted" title={workspace}>{workspace}</span>}
      </span>
    </a>
  );
}

const placeName = (current: ShellPage | undefined, shell: Shell) =>
  typeof current === "object" ? shell.workspace.projects.find((p) => p.id === current.project)?.name : current && PAGE_NAME[current];

export function AppShell({ shell, current, parent = false, children }: { shell: Shell; current?: ShellPage; parent?: boolean; children: ReactNode }) {
  const { user, workspace } = shell;
  const here = placeName(current, shell);
  return (
    <div className="flex min-h-dvh flex-col lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <a href="#main" className="sr-only z-30 bg-panel focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:px-4 focus:py-3">Skip to content</a>
      <div className="flex h-[60px] items-center gap-2.5 px-4 sm:px-8 lg:hidden">
        <Brand className="shrink-0 py-2.5" />
        {here && <span className="min-w-0 truncate text-sm text-muted">{here}</span>}
        <Menu className="relative ml-auto shrink-0">
          <summary className="flex h-11 cursor-pointer list-none items-center rounded-md border border-edge bg-panel px-3.5 text-sm font-medium [&::-webkit-details-marker]:hidden">Menu</summary>
          <div className="absolute top-[52px] right-0 z-30 max-h-[calc(100dvh-72px)] w-[min(320px,calc(100vw-32px))] overflow-y-auto rounded-card border border-line bg-panel p-2.5 shadow-[0_18px_50px_rgb(0_0_0/0.22)]">
            <Nav shell={shell} current={current} parent={parent} headingId="menu-projects" />
            <div className="mt-2.5 border-t border-line pt-2.5">
              <SignedInAs user={user} />
              <ThemeToggle withLabel className={quietRow} />
              <SignOutButton icon className={quietRow} />
            </div>
          </div>
        </Menu>
      </div>
      <div className="hidden lg:sticky lg:top-0 lg:z-20 lg:flex lg:h-dvh lg:flex-col lg:py-5 lg:pr-2 lg:pl-4">
        <Brand workspace={workspace.name} className="px-3 pt-1.5 pb-6" />
        <Nav shell={shell} current={current} parent={parent} headingId="nav-projects" />
        <div className="mt-1"><AccountMenu user={user} /></div>
      </div>
      <main id="main" className="min-w-0 flex-1 px-4 pt-5 pb-18 sm:px-8 sm:pt-7 sm:pb-24 lg:pt-8 lg:pl-6">
        <div className="w-full max-w-[1240px]">{children}</div>
      </main>
    </div>
  );
}
