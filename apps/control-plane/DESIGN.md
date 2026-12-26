# Control plane design

How the app at app.usetrawler.com looks, reads and behaves. This file is the one place for these rules: change it in the same pull request as a UI change that breaks one of them. The code it points to is the implementation; when they disagree, fix one of them.

## How a UI change goes

1. Draw it first, from the [Trawler design system](https://claude.ai/artifact/J6iaTXQi8L2opWNWoWWagv) in Claude and the nearest screen on its canvas. Draw 1440 and 390 wide, both themes, and every state the page can be in. The owner accepts the drawing before any code.
2. Answer three questions before drawing: what does the page conclude (the headline), what is the reader's next click (the one orange button), and is there a real capture that proves it (only then a stage).
3. Build it from the components named below. A missing one is added once and shared, not hand-rolled on a page.
4. Check it as [Checking a change](#checking-a-change) says. If a rule changed, change this file and the design system with it.

## The idea

Trawler sends AI people into a customer's app and comes back with proof. The proof is the largest thing we show.

- **The window.** Evidence is a browser window holding the real capture of the customer's app.
- **The lights go down when people go in.** The dark stage appears only where something is happening now or was recorded. Everything else is light, flat and quiet.
- **People are cursors.** The cursors with name flags on the home page are the people in the app.

## Principles

1. **The headline is the conclusion.** "2 defects confirmed", "Your sign-in page answered 502". Never the name of the page when there is something to conclude.
2. **One hero per screen.** One display headline, then at most one stage. A second stage on a page needs a reason.
3. **Orange once.** Orange means "this is your next click" and nothing else. Which button is orange depends on the state of the page: with open defects the Overview's orange button opens the worst defect, not a run.
4. **Proof before decision.** A defect shows its capture, then what happened, then steps, then the buttons.
5. **A frame is a promise.** The browser frame appears only around a real picture of the customer's app. Text without a picture goes in a plain panel, with no tabs and no address bar.
6. **Rows by default.** Lists are rows and hairlines. A border or a filled surface belongs to a control, a notice, a defect card or a stage.
7. **Numbers add up on the same screen.** If the headline says 6 reports, the groups below it hold 6.

## Tokens

CSS variables in [`src/app/globals.css`](src/app/globals.css), exposed to Tailwind as `bg-paper`, `text-ink` and so on. No hex values in components. Dark mode follows the system unless the account menu sets it.

### Base

| Token | Light | Dark | On a stage | Use |
| --- | --- | --- | --- | --- |
| `paper` | `#f6f6f7` | `#0b0d13` | the stage | Page background |
| `panel` | `#ffffff` | `#141822` | `#1d212b` (dark theme: `#222838`) | Fields, menus, defect cards, words panel |
| `ink` | `#171717` | `#eceef3` | `#eceef3` | Text, focus ring |
| `muted` | `#5c5c63` | `#a3a9b8` | `#a3a9b8` | Secondary text |
| `line` | `rgb(23 23 23 / .12)` | `rgb(236 238 243 / .14)` | as dark | Hairlines |
| `soft` | `rgb(23 23 23 / .05)` | `rgb(236 238 243 / .07)` | as dark | Hover, chosen row, disabled button |
| `edge` | `#85858d` | `#737a8c` | as dark | Borders of fields and secondary buttons |
| `stage` | `#12141a` | `#171c29` | | Stage background |
| `stage-rim` | transparent | `rgb(236 238 243 / .1)` | | 1px inner line that lifts the stage off dark paper |

A stage always uses the dark token set, in both themes: put the class `stage` on it and every token inside follows.

The evidence window shows the customer's app, so its colours never change with the theme: `window` `#ffffff`, `window-bar` `#dfe2e8`, `window-tint` `#f7f8fa`, `window-line` `#dcdfe6`, `window-edge` `#838a99`, `window-ink` `#1e2230`, `window-muted` `#4a5060`.

### Four meanings, four sets

A colour from one set never stands for something in another.

| Set | Token | Light | Dark and stage | Means |
| --- | --- | --- | --- | --- |
| Action | `action` | `#ff6b3d` | `#ff7a4f` | The next click. Text on it: `on-action` `#171717` |
| State | `ok` | `#1d7a4a` | `#5ec48f` | It worked |
| State | `warn` | `#8a5a00` | `#e5b450` | It waits for you |
| Severity, failure | `bad` | `#b42318` | `#f2766b` | A defect's severity, a refusal, a destructive button. Text on it: `on-bad` `#ffffff` / `#171717` |
| Person | `p1` | `#2b59d9` | `#8fb0ff` | First person |
| Person | `p2` | `#a3297d` | `#f08bcb` | Second |
| Person | `p3` | `#0b7285` | `#5cc9dc` | Third |
| Person | `p4` | `#6b46c9` | `#b9a2ff` | Fourth |
| Person | `p5` | `#66660f` | `#c6c65a` | Fifth |
| Person | `p6` | `#8a4b2a` | `#d9a283` | Sixth |
| Second try | `second` | `#3d4250` | `#c4c9d6` | The second agent, never a person |

Text on a person's flag is `on-p`: `#ffffff` light, `#12141a` dark. Orange is never a text colour, and "running" has no colour, only a pulse and the word.

`warn` marks something the reader has to do. "Finished this turn" is not that; it is plain text.

### Measured contrast

The lower of `paper` and `panel`. Text needs 4.5, borders of controls need 3.

| Pair | Light | Dark | Stage |
| --- | --- | --- | --- |
| `ink` | 16.6 | 15.3 | 13.9 |
| `muted` | 6.1 | 7.5 | 6.8 |
| `ok` | 4.9 | 8.3 | 7.5 |
| `warn` | 5.5 | 9.3 | 8.4 |
| `bad` | 6.1 | 6.4 | 5.8 |
| `p1` … `p6`, lowest | 5.2 | 7.8 | 7.1 |
| `edge` | 3.4 | 4.1 | 3.7 |
| `on-action` on `action` | 6.3 | 7.0 | 7.0 |
| `on-bad` on `bad` | 6.6 | 6.5 | 6.5 |
| `on-p` on a person, lowest | 5.6 | 8.1 | 8.1 |

[`contrast.test.ts`](src/app/contrast.test.ts) checks these pairs.

## Type

Geist for everything, Geist Mono for addresses, keys and code. The body sets `tabular-nums`. The classes are in [`controls.ts`](src/components/controls.ts); Tailwind's `text-xs` to `text-5xl` are set to these sizes in `globals.css`, so no other size exists.

| Class | Size / line | Tracking | Weight | Phone | Use |
| --- | --- | --- | --- | --- | --- |
| `display` | 52 / 54 | -0.04em | 600 | 36 / 38, -0.035em | A headline that concludes something |
| `pageTitle` | 30 / 34 | -0.028em | 600 | 26 / 30 | A page with nothing to conclude: Settings |
| `stageTitle` | 26 / 31 | -0.024em | 600 | 26 / 31 | The defect on a stage |
| `sectionTitle` | 22 / 28 | -0.018em | 600 | same | Sections of a page |
| `rowTitle` | 17 / 26 | -0.006em | 500 | same | Row titles; also `lead` (400, muted; 16 / 25 on a phone) |
| `text-sm`, the body | 15 / 24 | 0 | 400 | same | Text |
| `text-xs` | 13 / 20 | 0 | 400 | same | Meta. Nothing is smaller |

One `display` or `pageTitle` per page. Text lines stop at 68 characters: `max-w-text`. Fields use 16px or more on a phone so iOS does not zoom.

## Space and shape

- Steps: 4, 8, 12, 16, 24, 32, 48, 64. Between sections 64, inside a section at most 24.
- Radius: 6 (`rounded-md`) control, notice, severity and thumbnail; 12 (`rounded-window`) window and a panel inside a stage; 14 (`rounded-card`) card, panel and menu; 20 (`rounded-stage`) stage, 16 on a phone. A chat bubble has its own shape, `bubble`. Only the small marks of the timeline and the evidence window go outside this list.
- No shadows except under an open menu.

## Layout

- [`AppShell`](src/components/app-shell.tsx) holds every signed-in page: a 232px sidebar from 1024px, and content up to 1240px starting at one left edge. Pages never set their own outer width or centre themselves. Forms and prose stop at 768px.
- Use [`PageHead`](src/components/page-head.tsx) for every page title. Above it, only a way back: the product's address on a project, the breadcrumb on a run. The workspace is named in the sidebar. Its actions sit on the right, the orange one last.
- Pages outside the shell (sign-in, welcome, the 404 page, MCP consent) have their own simple layout on `paper` and use the same tokens, controls and words.
- **The right side has one job: what to do about the left side.** If a page has nothing to say there, the main column takes the full width.

| Page | Left | Right |
| --- | --- | --- |
| Run report | Window with the capture | 356px: severity, person, what happened, steps, buttons |
| Live run | Current action | 356px: what happened so far |
| Overview | Defects, then recent runs | 320px: projects |
| Settings | 300px: what this setting does | The fields |

- A stage stacks into one column when the window is 1180px wide or less.
- **Phone.** A `Menu` button opens the full list of pages. Nothing scrolls the page sideways. Facts become a two-column list. The stage runs 12px wider than the text on each side. A capture shows whole; `Enlarge` makes it 980px wide inside its own scrolling box. Every target is at least 40px high, buttons 44px.

## People

- Use [`Cursor`, `Person` and `PersonFlag`](src/components/person.tsx) with `toneOf(index)` from [`person-tones.ts`](src/app/runs/[id]/person-tones.ts).
- A person is a **coloured cursor and a name**. The colour follows the order in the plan and is the same on the plan, live, in a defect and in messages.
- Two forms: the **flag** (cursor and filled name, for introductions: the plan, an empty state) and the **inline** form (small cursor, bold name, everywhere else).
- Colour is never the only sign. The name is always there.
- From the seventh person the six colours repeat with an outlined cursor. A plan holds at most 12.
- The second try is a graphite cursor with the words "Second try". It has no name.
- Two cursors together, a person's and the graphite one, mean "Confirmed" and always stand next to that word.

## A defect

One component, three sizes, the same order of content: severity and person, title, what happened, proof, decision. On a run it is [`FindingRow`](src/app/runs/[id]/finding-row.tsx): a card is a closed `details.defect` that opens into its stage in place.

| Size | Where | Holds |
| --- | --- | --- |
| Row | Lists, Open defects | Title, severity, person, where and when, Confirmed |
| Card | Second and later defects of a run, Overview | Row plus a 300px capture, one sentence and `Show steps` |
| Stage | The worst defect of a run, a defect's own page | Everything: window, both captures, steps, buttons |

- **Severity** ([`Severity`](src/components/severity.tsx)) is one red in three weights, always with its word: High filled, Medium outlined, Low neutral outline.
- **The window** ([`EvidenceWindow`](src/app/runs/[id]/evidence-window.tsx)) has a tab for the person and one for the second try, the address, and `Enlarge`. Under the picture, both captures stay visible as thumbnails with what each agent said. The second try is never only behind a tab. A defect without captures has no window: its stage is text at reading width, with `Confirmed` beside the person.
- **Buttons:** `Copy as issue` is orange on the worst defect only; `Not a bug` is secondary.
- Groups on a report: confirmed (no heading, they lead), **Not settled**, **Rough edges**, **Ruled out**. Ruled-out titles are muted, never struck through, and always give the reason and who decided.

### The example on Add a project

`ExampleDefect` shows a find Trawler really made in Recurro, our demo app, recreated in English from the real app, and says so. If it changes, replace it with another real find: never an invented defect or an invented quote.

## Before a run

- The page answers "who goes in, where, and what does it cost" before the button. The title says who is ready, or who still needs a test account.
- One card per person in the order they go: name, what they were told, their goals, how they get in.
- `Start run` is never dead because of an unticked box. Pressed too early, it moves focus to the box and says what is missing.

## A live run

- `LiveStage` turns the lights down because somebody is inside the app: one person, one current action in large type, what they are trying, the last three steps. Several people at once get a switch, not several stages.
- When the people are done, the second try takes the same place.
- The right side tells what happened so far; the strip below shows how far each person is.
- There is no browser frame while there is no live picture. The full log stays behind `Show every step`, and an address that names a step opens it.

## Overview, Open defects and Settings

- With defects open, the orange button opens the worst one and `Start run` steps back. The worst defect is a card with its capture, the rest are rows.
- A run that is going is a dark strip that names who is inside.
- Projects stand on the right with one line on how each is doing.
- Settings: what a part is for on the left (300px), its fields on the right. One tab per kind of decision.

## States

- **Notice:** one shape, a tinted surface with an icon and text: `errorNote`, `warnNote`, `okNote` and `infoNote`. The first sentence says what happened, the button fixes it. No bars down the side.
- **Empty:** says what will appear here and has the one button that makes it appear. On Add a project it is a real example of a defect.
- **Loading:** pages are drawn on the server and arrive whole. There is no `loading.tsx` on purpose: it would send the page before a redirect or a missing page is known, so both would answer 200. A part that loads later draws its own shape in `soft`, without a shimmer.
- **Page error:** what failed, that runs keep going, `Try again`.
- **The verdict** of every run, its headline and the sentence under it, comes from [`verdictOf`](src/app/runs/[id]/verdict.ts); the row of facts is [`Facts`](src/components/facts.tsx).
- **Failed run:** the headline is the cause. Then the steps to fix it, and that this says nothing about defects in the product. No stage. People who never got in are not "Finished".
- **Clean run:** says what was checked and what the page showed.

## Buttons and fields

- All from [`controls.ts`](src/components/controls.ts); never hand-roll a control class. 44px high, 6px radius; `bigPrimaryButton` is 52px (fields 56px) for the one step that starts something.
- A field has a visible label above it, never a placeholder instead of one. Forms are `noValidate`: the app says what is wrong in its own words, and the server checks again.
- `primaryButton` orange, once per page. `secondaryButton` with an `edge` border. `dangerButton` outlined in `bad`.
- Links, from the same file:

| Style | Use |
| --- | --- |
| `link` | A link in ink, always underlined |
| `mutedLink` | A link inside muted text; `textButton` adds the size and colour for a button that reads as one |
| `quietLink` | Breadcrumbs and small additions such as `+ Add goal`: the underline comes on hover |
| `removeLink` | Removing something small: turns `bad` on hover |
| `rowLink` | The title of a row that is one link |
| `tapArea` | Added to any of them to make the target 40px high without moving the text |

- Surfaces, from the same file: `panel` (panel colour, hairline, card radius), `menuPanel` (the same with a shadow), `rows` (a list with hairlines). `quietButton` is the way out next to a `dangerButton`.
- A disabled button looks disabled. If a button waits for a tick, it stays clickable and says what is missing next to itself.
- A consent box is never ticked in advance.
- Focus is a 2px ink outline, 2px away.

## Motion

- **One moment:** when the second try sees the same thing, the `Confirmed` stamp lands: 420ms, `cubic-bezier(.23, 1, .32, 1)`, from scale 1.55 and -9° to its resting tilt. It plays once, live, and never on opening a finished report.
- A pulse marks what is running now.
- Colours and borders change in 150ms on hover; a button presses to 0.98.
- With `prefers-reduced-motion: reduce` the stamp appears in place, nothing pulses and nothing presses.

## Words

Sentence case, no exclamation marks, no full stop on buttons and labels. Times are local, `8 Nov 2026, 18:11`, from [`LocalTime`](src/components/local-time.tsx), and say which time they are (started, finished). Money is `$0.20 of $10.00`. Counts agree with their noun. `Run 0017`, `PR #21`, `Plan 1`.

One thing has one name. Use these and no synonyms.

| On screen | Means |
| --- | --- |
| **AI people**, then people | AI models with a role and goals, in a real browser |
| **Second try** | A second agent repeats the steps without knowing what was wrong |
| **Confirmed** | The second try saw the same |
| **Not settled** | The second try gave no answer |
| **Ruled out** | Nothing to fix, with the reason |
| **Rough edge** | Not broken, but it slowed someone down |
| **Not a bug** | Only the button |
| **Check again** | Compare both tries once more |
| **Who goes when** | Order of people |
| **Spending limit**, "Stops at $2.00" | The amount at which a run stops |
| **Your AI key** | Key to a model provider |
| **Trawler** | Whoever writes the plan, also from a pull request |
| **Goals worked** | The goal was achieved. One number across the app |
| **What they did** | Steps, messages and defects in one story |
| **Add a project** | The action and its page |
| **Open defects** | Confirmed and not fixed yet |

The first use of "AI people" and "Confirmed" on a page explains itself in the same sentence.

## Draw only what Trawler records

A screen that shows more promises something false. These are not recorded:

- **A live picture of the customer's app.** Captures exist for a report and at the end of the second try.
- **Proof of what should have been there,** or the spot on the capture where it went wrong. Never draw "expected against actual".
- **A person's role as its own field.** `PersonaSchema` has none: show the name alone and do not cut a role out of the brief.
- **What nobody has tried.** A clean run lists only what was checked.

A task that needs one of these starts in the engine.

## Checking a change

- Markup tests pin classes and words; update them with the rule.
- Open every touched screen at 1440, 820 and 390 in both themes. No sideways scroll, contrast at the values above, nothing under 13px, targets at least 40px on a phone, one orange button, no console errors.
- Turn on reduced motion once. Go through the page with the keyboard once.
- For a larger change, let someone who does not know what changed say what the page is and what they would click.
