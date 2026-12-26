"use client";
import { area, bigKeyField, bigPrimaryButton, display, errorNote, field, infoNote, lead, pageTitle, primaryButton, secondaryButton, sectionTitle } from "../../components/controls.ts";
import { unstable_isUnrecognizedActionError, unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ProductSummary, SignUp } from "@usetrawler/core/setup";
import { Tick } from "../../components/tick.tsx";
import { updatedSinceOpened } from "../../components/updated-since-opened.ts";
import { afterSetup } from "../../setup/after-setup.ts";
import { WORKING_MINUTES, type SetupProgress } from "../../setup/progress.ts";
import { describeProductAction, proposePeopleAction, readProductAction, setupProgressAction } from "./actions.ts";

const MAX_CHOSEN = 10;

type Step = "read" | "describe" | "propose";
const STEPS: { step: Step; title: string; working: string; done: string }[] = [
  { step: "read", title: "The page", working: "Reading the page…", done: "Read" },
  { step: "describe", title: "What the product does", working: "Finding what the product does…", done: "Understood" },
  { step: "propose", title: "People to try it", working: "Choosing people with different roles and goals…", done: "Ready" },
];

const SIGN_UP_NOTE: Record<SignUp, string> = {
  open: "People whose role anyone can have sign up; roles such as a reviewer or an administrator sign in with a test account.",
  closed: "Everyone signs in with a test account, which you add on the plan before the run starts.",
  unclear: "Trawler could not tell from the page. Setup decides per person; you can change it on the plan.",
};

type Feature = { title: string; summary: string; chosen: boolean };
type Stage =
  | { kind: "address" }
  | { kind: "byHand"; host: string; name: string; description: string }
  | { kind: "working"; step: Step; host: string; checking?: boolean; byHand?: boolean }
  | { kind: "context"; draftId: string; host: string; description: string; signUp: SignUp; features: Feature[]; byHand?: boolean };

export const LOST = Symbol("the request did not come back");

export async function reached<T>(call: () => Promise<T>, redo: string): Promise<T | { ok: false; error: string } | typeof LOST> {
  try {
    return await call();
  } catch (err) {
    unstable_rethrow(err);
    if (unstable_isUnrecognizedActionError(err)) return { ok: false, error: updatedSinceOpened(redo) };
    return LOST;
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ASK_EVERY_MS = 3000;
const TRIES = Math.ceil((WORKING_MINUTES * 60_000) / ASK_EVERY_MS) + 10;

export async function untilSettled(draftId: string, opts: { ask?: (draftId: string) => Promise<SetupProgress>; wait?: (ms: number) => Promise<unknown>; tries?: number; signal?: AbortSignal } = {}): Promise<SetupProgress | "unreachable" | "left"> {
  const ask = opts.ask ?? setupProgressAction;
  const wait = opts.wait ?? pause;
  for (let i = 0; i < (opts.tries ?? TRIES); i++) {
    await wait(ASK_EVERY_MS);
    if (opts.signal?.aborted) return "left";
    try {
      const progress = await ask(draftId);
      if (opts.signal?.aborted) return "left";
      if (progress.state !== "working") return progress;
    } catch {
      continue;
    }
  }
  return "unreachable";
}

export const LOST_MESSAGE = {
  read: "Trawler did not answer while reading the page. Check your connection and try again.",
  gone: "Trawler did not answer, and this setup was lost. Start again from the product's address.",
  failed: "Trawler's setup model could not write a plan this time. Start again from the product's address.",
  unreachable: "Trawler could not be reached for a few minutes. Check your connection and try again; a project that was already made is not made twice.",
  notChosen: "Trawler did not answer before it chose the people. Choose them again.",
};

type Settled = SetupProgress | "unreachable";

export function afterLostProposal(progress: Settled): { open: string } | { error: string; back: "context" | "address" } {
  if (progress === "unreachable") return { error: LOST_MESSAGE.unreachable, back: "context" };
  if (progress.state === "project") return { open: afterSetup(progress.projectId, progress.planId) };
  if (progress.state === "gone") return { error: LOST_MESSAGE.gone, back: "address" };
  return { error: LOST_MESSAGE.notChosen, back: "context" };
}

export function afterLostDescription(progress: Settled): { summary: ProductSummary } | { error: string } {
  if (progress !== "unreachable" && progress.state === "described") return { summary: progress.summary };
  if (progress === "unreachable") return { error: LOST_MESSAGE.unreachable };
  return { error: progress.state === "failed" ? LOST_MESSAGE.failed : LOST_MESSAGE.gone };
}

export function addressProblem(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Paste the product's address, such as https://app.example.com.";
  const host = /\s/.test(trimmed) ? "" : hostOf(trimmed);
  if (!host || !/^(localhost|\[[0-9a-f:.]+\]|[^.\s]+(\.[^.\s]+)+)(:\d+)?$/i.test(host)) return "That does not look like a web address. Paste one such as https://app.example.com.";
  return null;
}

function hostOf(raw: string): string {
  const trimmed = raw.trim();
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`).host;
  } catch {
    return trimmed;
  }
}

export function featuresFrom(summary: ProductSummary, chosenBefore: string[] = []): Feature[] {
  const before = new Set(chosenBefore.map((f) => f.toLowerCase()));
  const offered = summary.features.map((f, i) => ({ ...f, chosen: chosenBefore.length ? before.has(f.title.toLowerCase()) : i === 0 }));
  const kept = chosenBefore.filter((f) => !offered.some((o) => o.title.toLowerCase() === f.toLowerCase())).map((title) => ({ title, summary: "", chosen: true }));
  return [...offered, ...kept];
}

const BY_HAND_STEPS: typeof STEPS = [
  { step: "describe", title: "What the product does", working: "", done: "Written by you" },
  STEPS.find((s) => s.step === "propose")!,
];

export function Progress({ step, host, checking = false, byHand = false, title: Title = "h1" }: { step: Step; host: string; checking?: boolean; byHand?: boolean; title?: "h1" | "h2" }) {
  const steps = byHand ? BY_HAND_STEPS : STEPS;
  const at = steps.findIndex((s) => s.step === step);
  const minutes = byHand || step === "propose" ? "1–2" : "2–3";
  return (
    <div role="status" className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Title className={pageTitle}>{step === "propose" ? "Choosing the people" : `Reading ${host}`}</Title>
        <p className="max-w-xl text-muted">{byHand ? "Trawler chooses people with different roles and goals from your description." : "Trawler reads the product's page, works out what it does, and then chooses people with different roles and goals."}{` This usually takes ${minutes} minutes; keep this page open.`}</p>
        {checking && <p className="max-w-xl text-sm text-muted">Trawler did not answer. Checking whether setup finished…</p>}
      </div>
      <ol className="flex flex-col border-t border-line">
        {steps.map((s, i) => (
          <li key={s.step} aria-current={i === at ? "step" : undefined} className="flex items-start gap-3 border-b border-line py-3">
            <span aria-hidden className="grid h-5 w-4 place-items-center font-mono text-sm">
              {i < at ? <Tick className="mt-1 size-4 text-ok" /> : i === at ? <span className="h-3.5 w-3.5 rounded-full border-2 border-action border-t-transparent motion-safe:animate-spin" /> : <span className="text-muted">·</span>}
            </span>
            <span className="flex flex-col">
              <span className="text-sm font-medium">{s.title}</span>
              <span className="text-sm text-muted">{i < at ? s.done : i === at ? s.working : "Waiting"}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SetupWizard({ intro, example, firstRunFree = false, projectId, planId, newPlanName, projectHost, chosenBefore = [], initialDescription }: { intro?: React.ReactNode; example?: React.ReactNode; firstRunFree?: boolean; projectId?: string; planId?: string; newPlanName?: string; projectHost?: string; chosenBefore?: string[]; initialDescription?: string }) {
  const [stage, setStage] = useState<Stage>({ kind: "address" });
  const [url, setUrl] = useState("");
  const [extra, setExtra] = useState("");
  const [planName, setPlanName] = useState(newPlanName ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const polling = useRef<AbortController | null>(null);
  useEffect(() => () => polling.current?.abort(), []);
  const settle = async (draftId: string, step: Step, host: string, byHand = false) => {
    polling.current?.abort();
    const controller = new AbortController();
    polling.current = controller;
    setStage({ kind: "working", step, host, checking: true, byHand });
    return untilSettled(draftId, { signal: controller.signal });
  };

  const analyse = () => {
    const host = projectHost ?? hostOf(url);
    if (newPlanName !== undefined && !planName.trim()) return setError("Give the plan a name.");
    if (!projectId) {
      const problem = addressProblem(url);
      if (problem) return setError(problem);
    }
    setError(null);
    setStage({ kind: "working", step: "read", host });
    start(() => describe(host));
  };
  const describe = async (host: string) => {
    const read = await reached(() => readProductAction(projectId ? { projectId, ...(planId ? { planId } : {}), ...(newPlanName !== undefined ? { planName } : {}) } : { url }), "Reload the page to analyse the product.");
    if (read === LOST) return (setError(LOST_MESSAGE.read), setStage({ kind: "address" }));
    if (!read.ok && "privateAddress" in read) return (setError(null), setStage({ kind: "byHand", host, name: "", description: "" }));
    if (!read.ok) return (setError(read.error), setStage({ kind: "address" }));
    setStage({ kind: "working", step: "describe", host });
    const described = await reached(() => describeProductAction(read.draftId), "Reload the page to analyse the product.");
    let summary: ProductSummary;
    if (described === LOST) {
      const settled = await settle(read.draftId, "describe", host);
      if (settled === "left") return;
      const after = afterLostDescription(settled);
      if ("error" in after) return (setError(after.error), setStage({ kind: "address" }));
      summary = after.summary;
    } else if (!described.ok) {
      return (setError(described.error), setStage({ kind: "address" }));
    } else {
      summary = described.summary;
    }
    setStage({ kind: "context", draftId: read.draftId, host, description: initialDescription || summary.description, signUp: summary.signUp, features: featuresFrom(summary, chosenBefore) });
  };

  const startedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!projectId || newPlanName !== undefined || startedFor.current === projectId) return;
    startedFor.current = projectId;
    analyse();
  });

  if (stage.kind === "address" && projectId) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        {newPlanName !== undefined ? (
          <>
            <label className="flex max-w-xl flex-col gap-2">
              <span className="text-sm text-muted">Plan name</span>
              <input
                name="planName" type="text" maxLength={100} value={planName} onChange={(e) => setPlanName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); analyse(); } }}
                className={field}
              />
            </label>
            <p className="max-w-xl text-muted">Trawler reads {projectHost} again, lists what the product does, and proposes people for the features you choose. They go into a new plan with no test accounts; your other plans stay as they are.</p>
          </>
        ) : (
          <p className="max-w-xl text-muted">Trawler reads {projectHost} again, lists what the product does, and proposes people for the features you choose. Proposing replaces the people and goals on the plan. Test accounts stay; check who signs in with them afterwards.</p>
        )}
        {error && <p role="alert" className={errorNote}>{error}</p>}
        <button type="button" onClick={analyse} disabled={pending} className={`${primaryButton} self-start`}>
          {newPlanName !== undefined ? "Read the product" : "Read the product again"}
        </button>
      </div>
    );
  }

  if (stage.kind === "address") {
    return (
      <div className="grid items-start gap-x-14 gap-y-10 wide:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div>
          <h1 className={display}>Where does your app run?</h1>
          <p className={`mt-4 ${lead}`}>Paste the address of a staging or test copy, not the live product with real people&apos;s data. Trawler reads the page and suggests AI people who will use it, each with their own role and goals.</p>
          <form noValidate className="mt-8 flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); analyse(); }}>
            <label className="flex flex-col gap-1.5">
              <span className="font-medium">Address</span>
              <input
                name="url" type="text" inputMode="url" autoComplete="url" aria-invalid={error ? true : undefined} aria-describedby={error ? "address-problem" : undefined} value={url} onChange={(e) => setUrl(e.target.value)}
                placeholder="https://staging.example.com"
                className={bigKeyField}
              />
            </label>
            {error && <p role="alert" id="address-problem" className={errorNote}>{error}</p>}
            <button type="submit" disabled={pending} className={`${bigPrimaryButton} self-start max-sm:self-stretch`}>Suggest people</button>
          </form>
          <ul className="mt-8 flex flex-col gap-2.5">
            {["Takes 2 to 3 minutes. Nobody uses your app until you press Start.", ...(firstRunFree ? ["Your first run is free."] : []), "Behind a sign-in? You can add test accounts before the first run."].map((point) => (
              <li key={point} className="grid grid-cols-[20px_minmax(0,1fr)] gap-2"><Tick className="mt-1 size-4 text-ok" />{point}</li>
            ))}
          </ul>
        </div>
        {example}
      </div>
    );
  }

  if (stage.kind === "byHand") {
    const typed = stage;
    const describeByHand = () => {
      if (!typed.name.trim()) return setError("Give the product a name.");
      if (!typed.description.trim()) return setError("Say what the product does and who it is for.");
      setError(null);
      start(async () => {
        const read = await reached(() => readProductAction({ url, byHand: { name: typed.name, description: typed.description } }), "Reload the page to set up the product.");
        if (read === LOST) return setError(LOST_MESSAGE.read);
        if (!read.ok) return setError(read.error);
        setStage({ kind: "context", draftId: read.draftId, host: typed.host, description: typed.description.trim(), signUp: "unclear", features: [], byHand: true });
      });
    };
    return (
      <form noValidate className="flex max-w-3xl flex-col gap-6" onSubmit={(e) => { e.preventDefault(); describeByHand(); }}>
        <div className="flex flex-col gap-3">
          <h1 className={pageTitle}>What does your app do?</h1>
          <p className={lead}>{typed.host} is on a private network. Trawler cannot read a page that only your network or a CI job can reach, so tell it what the product is. The people still use it at {typed.host}, through a runner that can reach it.</p>
        </div>
        <label className="flex flex-col gap-2">
          <span className="text-sm text-muted">Product name</span>
          <input name="name" type="text" maxLength={200} value={typed.name} onChange={(e) => setStage({ ...typed, name: e.target.value })} className={field} />
        </label>
        <label className="flex flex-col gap-2">
          <span className="text-sm text-muted">What it does and who it is for</span>
          <textarea name="description" maxLength={2000} rows={4} value={typed.description} onChange={(e) => setStage({ ...typed, description: e.target.value })} className={`${area} resize-y`} />
        </label>
        {error && <p role="alert" className={errorNote}>{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
          <button type="button" onClick={() => { setError(null); setStage({ kind: "address" }); }} className="-ml-2 min-h-11 px-2 text-sm text-muted hover:text-ink">← Back</button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Choose the features
          </button>
        </div>
      </form>
    );
  }

  if (stage.kind === "working") return <Progress step={stage.step} host={stage.host} checking={stage.checking} byHand={stage.byHand} title={projectId ? "h2" : "h1"} />;
  const Title = projectId ? "h2" : "h1";

  const chosen = stage.features.filter((f) => f.chosen);
  const update = (patch: Partial<Extract<Stage, { kind: "context" }>>) => setStage({ ...stage, ...patch });
  const toggle = (i: number) => update({ features: stage.features.map((f, j) => (j === i ? { ...f, chosen: !f.chosen } : f)) });
  const addExtra = () => {
    const title = extra.trim();
    if (!title || chosen.length >= MAX_CHOSEN) return;
    const existing = stage.features.findIndex((f) => f.title.toLowerCase() === title.toLowerCase());
    update({ features: existing >= 0 ? stage.features.map((f, j) => (j === existing ? { ...f, chosen: true } : f)) : [...stage.features, { title, summary: "", chosen: true }] });
    setExtra("");
  };
  const propose = () => {
    setError(null);
    const context = stage;
    setStage({ kind: "working", step: "propose", host: stage.host, byHand: stage.byHand });
    start(async () => {
      const res = await reached(() => proposePeopleAction({ draftId: context.draftId, description: context.description, signUp: context.signUp, features: context.features.filter((f) => f.chosen).map((f) => f.title) }), "Reload the page and start again.");
      if (res === LOST) {
        const settled = await settle(context.draftId, "propose", context.host, context.byHand);
        if (settled === "left") return;
        const after = afterLostProposal(settled);
        if ("open" in after) return router.push(after.open);
        setError(after.error);
        return setStage(after.back === "context" ? context : { kind: "address" });
      }
      if (res && !res.ok) {
        setError(res.error);
        setStage(context);
      }
    });
  };

  const blank = !stage.byHand && !stage.description.trim() && stage.features.length === 0;
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <div className="flex flex-col gap-3">
        <Title className={pageTitle}>{stage.byHand || blank ? "What should the people know?" : "Did Trawler get your app right?"}</Title>
        <p className="max-w-xl text-muted">{stage.byHand || blank ? "We use this only to choose the people and their goals." : "We use this only to choose the people and their goals. Edit it if we misunderstood anything."}</p>
      </div>
      {blank && (
        <p className={infoNote}>Trawler could not tell from the page what the product does. Describe it below, then add the features the people should try.</p>
      )}
      <label className="flex flex-col gap-2">
        <span className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
          <span className="font-medium">What the app does</span><span className="text-muted">{stage.byHand ? "Written by you" : "Trawler's draft, change what is wrong"}</span>
        </span>
        <textarea aria-label="What the product does" value={stage.description} maxLength={2000} rows={4} onChange={(e) => update({ description: e.target.value })} className={`${area} resize-y`} />
      </label>
      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-2">
          <span className="text-sm font-medium">Can new people create an account themselves?</span>
          <select aria-describedby="sign-up-note" value={stage.signUp} onChange={(e) => update({ signUp: e.target.value as SignUp })} className={field}>
            <option value="open">Yes, anyone can sign up</option>
            <option value="closed">No, accounts come from an invitation or an admin</option>
            <option value="unclear">Not sure</option>
          </select>
        </label>
        <p id="sign-up-note" className="text-sm text-muted">{stage.byHand && stage.signUp === "unclear" ? "Setup decides per person; you can change it on the plan." : SIGN_UP_NOTE[stage.signUp]}</p>
      </div>
      <section className="flex flex-col gap-3" aria-labelledby="features-heading">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h3 id="features-heading" className={sectionTitle}>What should the people try?</h3>
            <p className="text-sm text-muted">{stage.byHand ? "Add each feature the people should try." : "We preselected the best match."}</p>
          </div>
          <p className="text-sm text-muted">Select one or more</p>
        </div>
        <ul className="flex flex-col gap-2">
          {stage.features.map((f, i) => (
            <li key={`${i}-${f.title}`}>
              <button type="button" aria-pressed={f.chosen} onClick={() => toggle(i)} disabled={!f.chosen && chosen.length >= MAX_CHOSEN} className={`flex w-full items-center gap-4 rounded-md border px-4 py-3 text-left transition-colors ${f.chosen ? "border-ink bg-soft" : "border-line bg-panel hover:border-muted"}`}>
                <span className="flex flex-1 flex-col">
                  <span className="font-medium">{f.title}</span>
                  {f.summary && <span className="text-sm text-muted">{f.summary}</span>}
                </span>
                <span aria-hidden className={f.chosen ? "text-ink" : "text-muted"}>{f.chosen ? "✓" : "+"}</span>
              </button>
            </li>
          ))}
        </ul>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addExtra(); }}>
          <input aria-label="Describe another feature" placeholder="Or describe another feature" value={extra} maxLength={300} onChange={(e) => setExtra(e.target.value)} className={`${field} flex-1`} />
          <button type="submit" className={secondaryButton}>Add</button>
        </form>
      </section>
      {projectId && <p className="text-sm text-muted">{newPlanName !== undefined ? `This creates the plan ${planName.trim()} with these people and goals. Your other plans stay as they are.` : "Proposing replaces the people and goals on the plan. Test accounts stay; check who signs in with them afterwards."}</p>}
      {error && <p role="alert" className={errorNote}>{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
        <button type="button" onClick={() => { setError(null); setStage({ kind: "address" }); }} className="-ml-2 min-h-11 px-2 text-sm text-muted hover:text-ink">← Back</button>
        <span className="text-sm text-muted">{chosen.length === 0 ? "Choose or add at least one feature" : chosen.length === 1 ? "1 feature selected" : `${chosen.length} features selected`}</span>
        <button type="button" onClick={propose} disabled={pending || chosen.length === 0} className={primaryButton}>
          Suggest people
        </button>
      </div>
    </div>
  );
}
