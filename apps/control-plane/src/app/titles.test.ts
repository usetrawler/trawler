import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";

vi.mock("../server/sentry.ts", () => ({ sentryMeta: () => null }));
vi.mock("next/font/google", () => ({ Geist: () => ({ variable: "" }), Geist_Mono: () => ({ variable: "" }) }));

const app = fileURLToPath(new URL(".", import.meta.url));
const pages = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("page.tsx")).sort();
const source = (page: string) => readFileSync(`${app}/${page}`, "utf8");
const staticTitle = (page: string) => /export const metadata: Metadata = \{\s*title:\s*("[^"]+"|\{\s*absolute:\s*"[^"]+"\s*\})\s*\};/.exec(source(page))?.[1]?.replace(/\s+/g, " ");
const dynamicTitle = (page: string) => /export async function generateMetadata\b[\s\S]*?return\s+(\w+)\(\s*await headers\(\),\s*id\s*(?:,\s*"([^"]+)"\s*)?\)/.exec(source(page))?.slice(1);

test("every page is named in its tab as the page, then Trawler; the overview spells it out, as the layout's template skips the layout's own segment", async () => {
  const { generateMetadata } = await import("./layout.tsx");
  expect(generateMetadata().title).toEqual({ default: "Trawler", template: "%s · Trawler" });
  expect(Object.fromEntries(pages.map((p) => [p, staticTitle(p) ?? dynamicTitle(p)]))).toEqual({
    "captures/[id]/page.tsx": ["capturePageTitle", undefined],
    "findings/page.tsx": '"Open defects"',
    "new/page.tsx": '"Add a project"',
    "page.tsx": '{ absolute: "Overview · Trawler" }',
    "projects/[id]/features/page.tsx": ["projectPageTitle", "Features"],
    "projects/[id]/overview/page.tsx": ["projectPageTitle", "Home"],
    "projects/[id]/page.tsx": ["projectPageTitle", "Plan"],
    "projects/[id]/plans/new/page.tsx": ["projectPageTitle", "New plan"],
    "projects/[id]/product/page.tsx": ["projectPageTitle", "Product"],
    "projects/[id]/pull-requests/page.tsx": ["projectPageTitle", "Pull requests"],
    "projects/[id]/runs/page.tsx": ["projectPageTitle", "Runs"],
    "runs/[id]/page.tsx": ["runPageTitle", undefined],
    "runs/[id]/plan/page.tsx": '"Plan used in run"',
    "runs/new/page.tsx": '"Start run"',
    "runs/page.tsx": '"Runs"',
    "settings/page.tsx": '"Settings"',
    "sign-in/page.tsx": '"Sign in"',
    "welcome/page.tsx": '"Choose your workspace"',
  });
});
