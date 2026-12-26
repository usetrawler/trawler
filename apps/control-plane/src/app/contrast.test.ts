import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./globals.css", import.meta.url)), "utf8");
const block = (selector: string) => { const start = css.indexOf(`\n${selector}`); return css.slice(start, css.indexOf("}", start)); };
const token = (text: string, name: string) => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`).exec(text)![1]!;
const dark = block(':root[data-theme="dark"],');
const themes = { light: block(":root,\n.evidence {"), dark, "system dark": block('  :root:not([data-theme="light"])') };
const stages = { light: themes.light, dark: block(':root[data-theme="dark"] {'), "system dark": themes["system dark"] };
const people = ["p1", "p2", "p3", "p4", "p5", "p6", "second"];

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const mix = (a: string, b: string, t: number) => `#${channels(a).map((c, i) => Math.round(c * t + channels(b)[i]! * (1 - t)).toString(16).padStart(2, "0")).join("")}`;

const expectReadable = (theme: string, backgrounds: string[]) => {
  for (const background of backgrounds) {
    for (const name of ["ink", "muted", "ok", "warn", "bad", ...people]) expect(contrast(token(theme, name), background), `${name} on ${background}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token(theme, "edge"), background), `edge on ${background}`).toBeGreaterThanOrEqual(3);
  }
};

test.each(Object.entries(themes))("text in the %s theme meets 4.5:1 and control borders 3:1, on the page and a panel, and so does text on a filled colour", (_, theme) => {
  expectReadable(theme, [token(theme, "paper"), token(theme, "panel")]);
  expect(contrast(token(theme, "on-action"), token(theme, "action"))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(token(theme, "on-bad"), token(theme, "bad"))).toBeGreaterThanOrEqual(4.5);
  for (const person of people) expect(contrast(token(theme, "on-p"), token(theme, person)), person).toBeGreaterThanOrEqual(4.5);
});

test.each(Object.entries(themes))("a notice in the %s theme keeps its text readable on its tint", (_, theme) => {
  for (const tone of ["ok", "warn", "bad", "muted"]) {
    const tint = mix(token(theme, tone), token(theme, "paper"), 0.1);
    for (const text of ["ink", "muted"]) expect(contrast(token(theme, text), tint), `${text} on the ${tone} notice`).toBeGreaterThanOrEqual(4.5);
  }
});

test.each(Object.entries(stages))("the dark stage in the %s theme uses the dark colours and keeps them readable", (_, theme) => {
  expectReadable(dark, [token(theme, "stage"), token(theme, "stage-panel")]);
});

test("the evidence window keeps its own light colours readable in every theme", () => {
  for (const background of ["window", "window-tint", "window-bar"]) {
    for (const text of ["window-ink", "window-muted"]) expect(contrast(token(themes.light, text), token(themes.light, background)), `${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(token(themes.light, "window-edge"), token(themes.light, "window"))).toBeGreaterThanOrEqual(3);
});

test("the dark colours are the same whether the system or the person asks for them", () => {
  const values = (text: string) => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
  expect(values(themes["system dark"])).toEqual({ ...values(dark), ...values(stages.dark) });
});

test("orange is never a text colour, outside the logo", () => {
  const src = fileURLToPath(new URL("..", import.meta.url));
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
  const bright = files.filter((f) => /(?<![\w-])text-action(?![\w-])/.test(readFileSync(`${src}/${f}`, "utf8"))).sort();
  expect(bright).toEqual(["components/brand-mark.tsx"]);
});
