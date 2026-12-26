"use client";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { LocalTime } from "../../components/local-time.tsx";
import { updatedSinceOpened } from "../../components/updated-since-opened.ts";
import { revokeMcpConnectionAction, type McpConnectionState } from "./actions.ts";
import { SettingsSection } from "./settings-section.tsx";
import { alert, button, danger, done, keepButton, row, rows } from "./styles.ts";

export interface ConnectionView {
  id: string;
  clientName: string;
  clientHost: string | null;
  projectName: string | null;
  runControl: boolean;
  limit: { runsPerDay: number; spendUsdPerDay: number; runs: number; spentUsd: number; nextFreeAt: string | null } | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export async function revokeConnection(previous: McpConnectionState, form: FormData): Promise<McpConnectionState> {
  try {
    return await revokeMcpConnectionAction(previous, form);
  } catch (err) {
    if (!unstable_isUnrecognizedActionError(err)) throw err;
    return { error: updatedSinceOpened("Reload the page to disconnect it.") };
  }
}

export function McpConnections({ connections }: { connections: ConnectionView[] }) {
  const [state, revoke, revoking] = useActionState<McpConnectionState, FormData>(revokeConnection, {});
  const [asking, setAsking] = useState<string | null>(null);
  useEffect(() => {
    if (state.revoked || state.error) setAsking(null);
  }, [state]);
  return (
    <SettingsSection id="connections-heading" title="Connected now" about={<p>Your assistants, signed in as you. These belong to you, not to the workspace. Disconnecting one ends its access at once.</p>}>
      {state.error && <p role="alert" className={alert}>{state.error}</p>}
      <p role="status" className={`${done} empty:-mb-4`}>{state.revoked && !revoking ? "Disconnected." : ""}</p>
      {connections.length === 0 ? (
        <p className="text-muted">No assistant is connected.</p>
      ) : (
        <ul className={rows}>
          {connections.map((c) => (
            <li key={c.id} className={row}>
              <div className="min-w-0">
                <p className="truncate text-lg font-medium">{c.clientName}{c.clientHost && <span className="font-normal text-muted">, {c.clientHost}</span>}</p>
                <p className="text-muted">
                  {c.runControl ? <strong className="font-semibold text-ink">Can start and stop runs</strong> : "Can read only"}, {c.projectName ? `only ${c.projectName}` : "every project"}, connected <LocalTime iso={c.createdAt} />, {c.lastUsedAt ? <>last used <LocalTime iso={c.lastUsedAt} /></> : "never used"}
                </p>
              </div>
              {c.limit && (
                <p className="basis-full text-muted">
                  Last 24 hours: <strong className="font-semibold text-ink">{c.limit.runs} of {c.limit.runsPerDay}</strong> runs, <strong className="font-semibold text-ink">${c.limit.spentUsd.toFixed(2)} of ${c.limit.spendUsdPerDay.toFixed(2)}</strong> spent, counting the whole spending limit of runs that have not finished.
                  {c.limit.nextFreeAt && <> The oldest start leaves the window at <LocalTime iso={c.limit.nextFreeAt} />.</>}
                </p>
              )}
              {asking === c.id ? (
                <form action={revoke} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="id" value={c.id} />
                  <span>Disconnect {c.clientName} ({c.projectName ? `only ${c.projectName}` : "every project"}, connected {c.createdAt.slice(0, 10)})? It stops working at once.</span>
                  <button type="submit" aria-disabled={revoking || undefined} onClick={(e) => { if (revoking) e.preventDefault(); }} className={danger}>{revoking ? "Disconnecting…" : "Disconnect"}</button>
                  <button type="button" onClick={() => setAsking(null)} className={keepButton}>Keep it</button>
                </form>
              ) : (
                <button type="button" onClick={() => setAsking(c.id)} aria-label={`Disconnect ${c.clientName}, ${c.projectName ? `only ${c.projectName}` : "every project"}, connected ${c.createdAt.slice(0, 10)}`} className={button}>Disconnect</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
