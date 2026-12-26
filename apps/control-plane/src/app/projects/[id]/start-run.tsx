"use client";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import type { KeyHint } from "../../../credentials/credentials.ts";
import { bigPrimaryButton, bigSecondaryButton, checkbox, errorNote, field, warnNote } from "../../../components/controls.ts";
import { Facts } from "../../../components/facts.tsx";
import { KeyFields } from "../../../components/key-fields.tsx";
import { updatedSinceOpened } from "../../../components/updated-since-opened.ts";
import { detectProvider, PROVIDER_LABEL, type Provider } from "../../../llm/provider-kinds.ts";
import type { KeyInput } from "../../../llm/key-input.ts";
import type { Price, PriceRange } from "../../../llm/prices.ts";
import { DEFAULT_RUN, estimateUsd, FIRST_RUN_ON_US } from "../../../runs/models.ts";
import { runPath, runTitle } from "../../../runs/status.ts";
import { modelsForKeyAction, priceRangeAction, startRunAction, type ModelList, type StartState } from "./actions.ts";
import { LegalLinks } from "../../../components/legal-links.tsx";

const usd = (n: number) => `$${n.toFixed(2)}`;
const perMillion = (n: number) => `$${n >= 0.1 || n === 0 ? n.toFixed(2) : n.toFixed(3)}`;

export async function startTheRun(previous: StartState, form: FormData): Promise<StartState> {
  try {
    return await startRunAction(previous, form);
  } catch (err) {
    if (!unstable_isUnrecognizedActionError(err)) throw err;
    return { ...(previous.keyHint ? { keyHint: previous.keyHint } : {}), error: updatedSinceOpened("Reload the page to start the run.") };
  }
}

export const modelsForKey = (input: KeyInput): Promise<ModelList> =>
  modelsForKeyAction(input).catch((err) => {
    if (!unstable_isUnrecognizedActionError(err)) throw err;
    return { ok: false, error: updatedSinceOpened("Reload the page to list the models.") };
  });

export const priceRangeFor = (modelId: string): Promise<PriceRange | null> =>
  priceRangeAction(modelId).catch(() => null);

const priceText = (low: Price, high: Price) => {
  const span = (a: number, b: number) => (a === b ? perMillion(a) : `${perMillion(a)}–${perMillion(b)}`);
  const text = `${span(low.promptUsdPerMtok, high.promptUsdPerMtok)} in / ${span(low.completionUsdPerMtok, high.completionUsdPerMtok)} out per million tokens`;
  return low.promptUsdPerMtok === high.promptUsdPerMtok && low.completionUsdPerMtok === high.completionUsdPerMtok ? text : `${text}, depending on the provider OpenRouter routes each call to`;
};

export function Estimate({ price, range, goalsPerTurn, personas, modelChosen }: { price: Price | null; range: PriceRange | null; goalsPerTurn: number[]; personas: number; modelChosen: boolean }) {
  const estimate = price ? estimateUsd(range?.low ?? price, goalsPerTurn, range?.high ?? price) : null;
  const turns = goalsPerTurn.length;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted">Likely price</p>
      {estimate ? (
        <>
          <p className="text-2xl font-semibold">{usd(estimate.low)}–{usd(estimate.high)}</p>
          <p className="text-sm text-muted">{personas} {personas === 1 ? "person" : "people"}{turns > personas ? ` taking ${turns} turns` : ""}, plus about {usd(estimate.perDefect)} for each problem tried a second time.</p>
        </>
      ) : (
        <>
          <p className="text-2xl font-semibold">Unknown</p>
          <p className="text-sm text-muted">{modelChosen ? `Without a price Trawler cannot count dollars, so the run stops after ${(DEFAULT_RUN.tokenCap / 1_000_000).toFixed(0)} million tokens instead. Watch your provider's billing.` : "Choose a model to see an estimate."}</p>
        </>
      )}
    </div>
  );
}

export interface StartRefusal {
  message: string;
  activeRun?: { id: string; number: number };
}

function OpenRun({ run }: { run?: { id: string; number: number } }) {
  return run ? <> <a href={runPath(run.number)} className="underline underline-offset-4 hover:text-ink">Open {runTitle(run.number)}</a></> : null;
}

export function Submit({ blocked, pending, noticed, checksKey }: { blocked?: string; pending: boolean; noticed: boolean; checksKey: boolean }) {
  const describedBy = [blocked ? "start-blocked" : null, noticed ? "start-notice" : null].filter(Boolean).join(" ");
  return (
    <button type="submit" disabled={pending || Boolean(blocked)} aria-describedby={describedBy || undefined} className={bigPrimaryButton}>
      {pending ? (checksKey ? "Checking the key…" : "Starting…") : "Start run"}
    </button>
  );
}

export function OnUs({ range, goalsPerTurn }: { range: PriceRange | null | undefined; goalsPerTurn: number[] }) {
  const estimate = range ? estimateUsd(range.low, goalsPerTurn, range.high) : null;
  return (
    <>
      <input type="hidden" name="onUs" value="1" />
      <Facts facts={[
        ["Price", "Free, your first run is on us"],
        ["Stops at", `${usd(FIRST_RUN_ON_US.budgetUsd)} of AI use, which we pay`],
        ["AI model", FIRST_RUN_ON_US.modelName],
      ]} />
      <p className="max-w-[68ch] text-sm text-muted">No AI key needed. If the run reaches the limit it stops, and you keep what it found. After this one, runs use your own AI key.</p>
      {estimate && estimate.high > FIRST_RUN_ON_US.budgetUsd && <p className="text-sm text-warn">This plan may cost more than the limit, so the run may stop before everyone finishes.</p>}
    </>
  );
}

function SignOff({ changeHref, children }: { changeHref?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
      {changeHref && <a href={changeHref} className={bigSecondaryButton}>Change the plan</a>}
      {children}
    </div>
  );
}

export function StartRun({ projectId, planId, planLabel, projectName, personas, goalsPerTurn = Array.from({ length: personas }, () => 1), keyHint: savedHint, canManageKey, authorisedBefore, firstRunOnUs, blocked, refusal, closedBeta, changeHref, onStarting }: {
  projectId: string; planId: string; planLabel?: string; projectName: string; personas: number; goalsPerTurn?: number[]; keyHint: KeyHint | null; canManageKey: boolean; authorisedBefore: boolean; firstRunOnUs?: boolean; blocked?: string; refusal?: StartRefusal; closedBeta?: string; changeHref?: string; onStarting?: (starting: boolean) => void;
}) {
  const [state, action, pending] = useActionState<StartState, FormData>(startTheRun, {});
  const keyHint = state.keyHint ?? savedHint;
  const [replacingKey, setReplacingKey] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [chosenProvider, setChosenProvider] = useState<Provider | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [list, setList] = useState<ModelList | null>(null);
  const [loading, setLoading] = useState(false);
  const [modelId, setModelId] = useState("");
  const [ranged, setRanged] = useState<{ modelId: string; range: PriceRange | null } | null>(null);
  const [cap, setCap] = useState(DEFAULT_RUN.budgetUsd);
  const [authorised, setAuthorised] = useState(false);
  const [payingOwn, setPayingOwn] = useState(false);
  const toggledPayer = useRef(false);
  const focusAfterToggle = (toggle: HTMLButtonElement | null) => {
    if (toggle && toggledPayer.current) {
      toggledPayer.current = false;
      toggle.focus();
    }
  };
  const choosePayer = (own: boolean) => {
    toggledPayer.current = true;
    setPayingOwn(own);
  };
  const tooManyForUs = Boolean(firstRunOnUs) && personas > FIRST_RUN_ON_US.maxPeople;
  const onUs = Boolean(firstRunOnUs) && !tooManyForUs && !payingOwn && !closedBeta;
  const backToReplace = useRef(false);

  const typingKey = !keyHint || replacingKey;
  const detected = apiKey.trim() ? detectProvider(apiKey) : null;
  const provider: Provider | null = typingKey ? (apiKey.trim().length >= 20 ? chosenProvider ?? detected ?? "custom" : null) : keyHint!.provider;
  const noKey = !onUs && !keyHint && !canManageKey ? "Ask an owner or admin of this workspace to add an AI key." : undefined;

  useEffect(() => {
    if (onUs || closedBeta) return;
    if (typingKey && (!provider || (provider === "custom" && !/^https:\/\/.+/.test(baseUrl)))) {
      setList(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      const result = await modelsForKey(typingKey ? { key: apiKey, provider: provider ?? undefined, baseUrl } : {});
      if (cancelled) return;
      setLoading(false);
      setList(result);
      if (result.ok) setModelId((current) => (current && (result.models.some((m) => m.id === current) || !typingKey) ? current : result.suggested));
    }, typingKey ? 500 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [onUs, typingKey, apiKey, provider, baseUrl]);
  useEffect(() => onStarting?.(pending), [pending, onStarting]);

  const price = list?.ok ? list.models.find((m) => m.id === modelId)?.price ?? null : null;
  const routed = list?.ok && list.provider === "openrouter" && price !== null;
  const range = routed && ranged?.modelId === modelId ? ranged.range : null;
  useEffect(() => {
    if (!routed) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const found = await priceRangeFor(modelId);
      if (!cancelled) setRanged({ modelId, range: found });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [routed, modelId]);
  useEffect(() => {
    if (!onUs) return;
    let cancelled = false;
    priceRangeFor(FIRST_RUN_ON_US.model).then((found) => {
      if (!cancelled) setRanged({ modelId: FIRST_RUN_ON_US.model, range: found });
    });
    return () => {
      cancelled = true;
    };
  }, [onUs]);
  const onUsRange = ranged?.modelId === FIRST_RUN_ON_US.model ? ranged.range : undefined;
  const [refusalAtAnswer, setRefusalAtAnswer] = useState(refusal?.message);
  useEffect(() => setRefusalAtAnswer(refusal?.message), [state]);
  const [asked, setAsked] = useState(false);
  const tick = useRef<HTMLInputElement>(null);
  const shownError = state.error && (!state.refused || refusalAtAnswer === refusal?.message) ? state.error : null;
  const notice = refusal && shownError !== refusal.message ? refusal : null;
  const going = refusal?.activeRun ? "One run at a time. Reload this page when it ends." : undefined;
  const estimate = price ? estimateUsd(range?.low ?? price, goalsPerTurn, range?.high ?? price) : null;
  const label = provider && provider !== "custom" ? PROVIDER_LABEL[provider] : null;

  if (closedBeta) {
    return (
      <form id="start" onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-5">
        <h2 className="sr-only">Start a run of {projectName}{planLabel && `, ${planLabel}`}</h2>
        <p id="start-blocked" className={warnNote}>{closedBeta}</p>
        <SignOff changeHref={changeHref}><Submit blocked={closedBeta} pending={false} noticed={false} checksKey={false} /></SignOff>
      </form>
    );
  }

  return (
    <form
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        if (!authorisedBefore && !authorised) {
          setAsked(true);
          tick.current?.focus();
          return;
        }
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      id="start"
      noValidate
      className="flex flex-col gap-5">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="planId" value={planId} />
      <h2 className="sr-only">Start a run of {projectName}{planLabel && `, ${planLabel}`}</h2>
      {notice && <p id="start-notice" className={warnNote}>{notice.message}<OpenRun run={notice.activeRun} /></p>}

      {onUs ? (
        <>
          <OnUs range={onUsRange} goalsPerTurn={goalsPerTurn} />
          {(keyHint || canManageKey) && (
            <p className="text-sm">
              <button type="button" ref={focusAfterToggle} onClick={() => choosePayer(true)} className="text-muted underline underline-offset-4 hover:text-ink">{keyHint ? `Pay with your ${PROVIDER_LABEL[keyHint.provider]} key ${keyHint.hint} instead` : "Pay with your own AI key instead"}</button>
            </p>
          )}
        </>
      ) : (
        <>
          {tooManyForUs && <p className="text-sm text-muted">The first run on Trawler takes up to {FIRST_RUN_ON_US.maxPeople} people, and this plan has {personas}. Remove people from the plan to use it, or pay with your own AI key.</p>}
          {payingOwn && (
            <p className="text-sm">
              <button type="button" ref={focusAfterToggle} onClick={() => choosePayer(false)} className="text-muted underline underline-offset-4 hover:text-ink">Use the free first run instead</button>
            </p>
          )}
          {!typingKey ? (
            <p className="text-sm">
              <span className="text-muted">Pays with your {PROVIDER_LABEL[keyHint!.provider]} key </span>
              <span className="font-mono">{keyHint!.hint}</span>
              {canManageKey && <button type="button" ref={(replace) => { if (replace && backToReplace.current) { backToReplace.current = false; replace.focus(); } }} onClick={() => setReplacingKey(true)} className="ml-3 text-muted underline underline-offset-4 hover:text-ink">Replace</button>}
            </p>
          ) : noKey ? null : (
            <KeyFields
              apiKey={apiKey} onKey={setApiKey} detected={detected} chosen={chosenProvider} onChoose={setChosenProvider}
              provider={provider} baseUrl={baseUrl} onBaseUrl={setBaseUrl} required={!keyHint} autoFocus={Boolean(keyHint)}
              errorId={state.error && state.field === "key" ? "start-error" : undefined} baseUrlErrorId={state.error && state.field === "baseUrl" ? "start-error" : undefined}
              aside={keyHint && <button type="button" onClick={() => { backToReplace.current = true; setReplacingKey(false); setApiKey(""); }} className="h-12 px-3 text-sm text-muted hover:text-ink">Keep {keyHint.hint}</button>}
            />
          )}

          {(provider || !typingKey) && (
            <label className="flex flex-col gap-2">
              <span className="text-sm text-muted">Model{label ? ` from ${label}` : ""}. Pick one, or type the exact name of any model your key can use.</span>
              <input name="model" list="model-options" required value={modelId} onChange={(e) => setModelId(e.target.value)} placeholder={loading ? "Loading models…" : "model name"} autoComplete="off" spellCheck={false} className={field} />
              <datalist id="model-options">{list?.ok && list.models.map((m) => <option key={m.id} value={m.id} />)}</datalist>
              {list && !list.ok && <span className="text-sm text-warn">{list.error}</span>}
              {modelId && list?.ok && (
                <span className="text-sm text-muted">
                  {price ? priceText(range?.low ?? price, range?.high ?? price) : "Price unknown for this model."}
                </span>
              )}
            </label>
          )}

          <Estimate price={price} range={range} goalsPerTurn={goalsPerTurn} personas={personas} modelChosen={Boolean(modelId)} />
          {estimate || !modelId ? (
            <label className="flex flex-col gap-2">
              <span className="text-sm text-muted">Stops at (USD). The last AI call can take it slightly past, and you keep what it found so far.</span>
              <input name="budget" type="number" min={0.1} max={50} step={0.1} value={cap} onChange={(e) => setCap(Number(e.target.value))} className={`${field} w-40`} />
              {estimate && cap > 0 && cap < estimate.high && <span className="text-sm text-warn">That is less than the likely price, so the run may stop before everyone finishes.</span>}
            </label>
          ) : (
            <input type="hidden" name="budget" value={DEFAULT_RUN.budgetUsd} />
          )}
        </>
      )}
      {personas > 1 && (
        <label className="flex cursor-pointer items-start gap-3 py-1.5">
          <input type="checkbox" name="conversation" className={checkbox} />
          <span>Let the people work at the same time and talk to each other</span>
        </label>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3.5 border-t border-line pt-[22px]">
        {authorisedBefore ? (
          <p className="min-w-0 flex-[1_1_360px] text-muted">You confirmed before that this address may be tested and holds no real people&apos;s data.</p>
        ) : (
          <label className="flex min-w-0 flex-[1_1_360px] cursor-pointer items-start gap-3 py-1.5">
            <input ref={tick} type="checkbox" name="authorised" aria-required="true" aria-invalid={asked && !authorised ? true : undefined} aria-describedby={asked && !authorised ? "start-tick" : undefined} checked={authorised} onChange={(e) => setAuthorised(e.target.checked)} className={checkbox} />
            <span>I&apos;m allowed to test this address, and it holds no real people&apos;s data.</span>
          </label>
        )}
        <SignOff changeHref={changeHref}><Submit blocked={blocked ?? noKey ?? going} pending={pending} noticed={Boolean(notice)} checksKey={!onUs} /></SignOff>
        {asked && !authorised && !authorisedBefore && <p role="alert" id="start-tick" className="basis-full font-medium text-bad">Tick the box first. Trawler needs your word that you may test this address.</p>}
        {(blocked ?? noKey ?? going) && <p id="start-blocked" className="basis-full text-muted">{blocked ?? noKey ?? going}</p>}
      </div>
      {shownError && <p role="alert" id="start-error" className={errorNote}>{shownError}<OpenRun run={state.activeRun} /></p>}
      <LegalLinks lead="Hosted runs follow" />
    </form>
  );
}
