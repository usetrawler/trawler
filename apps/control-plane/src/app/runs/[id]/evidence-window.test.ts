import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { EvidenceWindow } from "./evidence-window.tsx";
import { sightsOf } from "./finding-row.tsx";
import { SECOND_TRY, toneOf } from "./person-tones.ts";
import type { ReportFinding } from "./run-types.ts";

const REPORTED = "11111111-1111-4111-8111-111111111111";
const REPLAYED = "22222222-2222-4222-8222-222222222222";
const finding = (reported: string | null, replayed: string | null, over = {}) => ({ key: "ana:f1", personaName: "Ana", title: "Save fails", quote: "It never saves.", page: "/invoices", replay: { observed: "A 500 page." }, screenshots: { reported, replayed }, sameReports: [], ...over }) as unknown as ReportFinding;
const sights = (reported: string | null, replayed: string | null, over = {}) => sightsOf(finding(reported, replayed, over), "app.acme.test", new Map([["ana", toneOf(0)], ["lee", toneOf(1)]]));
const render = (reported: string | null, replayed: string | null, props = {}) => renderToStaticMarkup(createElement(EvidenceWindow, { sights: sights(reported, replayed), wide: false, onWide: () => {}, onOpen: () => {}, ...props }));

test("both tries stay visible under the picture with what each agent said, and each can be shown in the window", () => {
  const html = render(REPORTED, REPLAYED);
  expect(html.match(new RegExp(`src="/api/artifacts/${REPORTED}"`, "g"))).toHaveLength(2);
  expect(html).toContain(`src="/api/artifacts/${REPLAYED}"`);
  expect(html).toContain("Ana said</b>“It never saves.”");
  expect(html).toContain("Second try saw</b>A 500 page.");
  expect(html).toContain('aria-label="Show the page where the second try of “Save fails” ended"');
  expect(html).toContain(">app.acme.test/invoices<");
  expect(html).toContain("Passwords and other secrets are blacked out.");
});

test("the capture keeps its 16:9 place, says what it shows and opens its page in the same tab", () => {
  const html = render(REPORTED, null);
  expect(html).toMatch(new RegExp(`<a href="/captures/${REPORTED}"[^>]*><img src="/api/artifacts/${REPORTED}" alt="The page when Ana reported “Save fails”" width="1280" height="720"`));
  expect(html).not.toMatch(/target=/);
  expect(html).not.toContain("<button type=\"button\" aria-pressed=\"true\" aria-label");
});

test("the stamp appears only on a confirmed defect and lands only when it was confirmed just now", () => {
  expect(render(REPORTED, REPLAYED)).not.toContain("Confirmed");
  expect(render(REPORTED, REPLAYED, { confirmed: true })).toMatch(/-rotate-3[^>]*>.*Confirmed<\/span>/);
  expect(render(REPORTED, REPLAYED, { confirmed: true })).not.toContain("stamp_420ms");
  expect(render(REPORTED, REPLAYED, { confirmed: true, landing: true })).toContain("motion-safe:animate-[stamp_420ms");
});

test("the second try never claims an address, other people who met the defect get their own tab, and a finding without captures has no window", () => {
  const all = sights(REPORTED, REPLAYED, { sameReports: [{ key: "lee:f2", personaName: "Lee", title: "Save does nothing", quote: null, page: "pay.acme.test/x", screenshots: { reported: "33333333-3333-4333-8333-333333333333", replayed: null } }] });
  expect(all.map((s) => [s.who, s.address, s.tone])).toEqual([["Ana", "app.acme.test/invoices", toneOf(0)], ["Lee", "pay.acme.test/x", toneOf(1)], ["Second try", "Where the second try ended", SECOND_TRY]]);
  expect(render(null, null)).toBe("");
});
