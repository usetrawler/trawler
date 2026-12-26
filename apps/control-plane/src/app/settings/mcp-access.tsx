"use client";
import { checkbox, infoNote } from "../../components/controls.ts";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { startTransition, useActionState, useEffect, useState } from "react";
import { updatedSinceOpened } from "../../components/updated-since-opened.ts";
import { setMcpAccessAction, type McpAccessState } from "./actions.ts";
import { SettingsSection } from "./settings-section.tsx";
import { alert, button, done } from "./styles.ts";

export async function setMcpAccess(previous: McpAccessState, form: FormData): Promise<McpAccessState> {
  try {
    return await setMcpAccessAction(previous, form);
  } catch (err) {
    if (!unstable_isUnrecognizedActionError(err)) throw err;
    return { error: updatedSinceOpened("Reload the page to change MCP access.") };
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function saidAfterSaving(state: McpAccessState): string {
  if (!state.saved) return "";
  const parts = ["Saved."];
  if (state.revokedGrants) parts.push(`${plural(state.revokedGrants, "connection was", "connections were")} disconnected.`);
  else if (state.strippedGrants) parts.push(`${plural(state.strippedGrants, "connection lost", "connections lost")} the right to start and stop runs.`);
  return parts.join(" ");
}

export function McpAccess({ orgId, connectionsAllowed, runControlAllowed, canManage }: { orgId: string; connectionsAllowed: boolean; runControlAllowed: boolean; canManage: boolean }) {
  return (
    <SettingsSection id="mcp-heading" title="AI assistants" about={<><p>Let Claude, Cursor or another assistant read this workspace&apos;s projects, runs and defects. They connect over MCP, signed in as the member who connects them.</p>{!canManage && <p>Only an owner or admin of this workspace can change this.</p>}</>}>
      {canManage
        ? <McpAccessForm orgId={orgId} connectionsAllowed={connectionsAllowed} runControlAllowed={runControlAllowed} />
        : <p>{connectionsAllowed ? `Assistants can connect, and ${runControlAllowed ? "can" : "cannot"} start and stop runs.` : "Assistants cannot connect."}</p>}
    </SettingsSection>
  );
}

function McpAccessForm({ orgId, connectionsAllowed, runControlAllowed }: { orgId: string; connectionsAllowed: boolean; runControlAllowed: boolean }) {
  const [state, action, pending] = useActionState<McpAccessState, FormData>(setMcpAccess, {});
  const [connections, setConnections] = useState(connectionsAllowed);
  const [runControl, setRunControl] = useState(runControlAllowed);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setConnections(connectionsAllowed);
    setRunControl(runControlAllowed);
  }, [connectionsAllowed, runControlAllowed]);
  const said = touched || pending ? "" : saidAfterSaving(state);
  const disconnecting = connectionsAllowed && !connections;
  const takingControl = !disconnecting && runControlAllowed && !runControl;
  return (
    <form
      className="flex flex-col gap-[18px]"
      onChange={() => setTouched(true)}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const data = new FormData(e.currentTarget);
        setTouched(false);
        startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="org" value={orgId} />
      <label className="flex items-start gap-3">
        <input type="checkbox" name="connections" checked={connections} onChange={(e) => { setConnections(e.target.checked); if (!e.target.checked) setRunControl(false); }} className={checkbox} />
        <span><strong className="font-medium">Assistants can connect</strong><span className="block text-muted">Turning this off disconnects all of them at once.</span></span>
      </label>
      <label className={`flex items-start gap-3 ${connections ? "" : "opacity-60"}`}>
        <input type="checkbox" name="runControl" checked={runControl} disabled={!connections} onChange={(e) => setRunControl(e.target.checked)} className={checkbox} />
        <span><strong className="font-medium">Assistants can start and stop runs</strong><span className="block text-muted">Runs spend this workspace&apos;s budget. Turning this off takes the right from the assistants connected now; to get it back, each person connects again and agrees.</span></span>
      </label>
      {disconnecting && <p className={alert}>Saving disconnects every AI assistant connection of this workspace, for everyone, at once. They have to connect again and agree again once you allow it.</p>}
      {takingControl && <p className={infoNote}>Saving removes the right to start and stop runs from every existing connection. Turning it on again later does not bring it back.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" aria-disabled={pending || undefined} className={button}>{pending ? "Saving…" : disconnecting ? "Disconnect everyone and save" : "Save"}</button>
        <span role="status" className={done}>{said}</span>
      </div>
      {state.error && !pending && <p role="alert" className={alert}>{state.error}</p>}
    </form>
  );
}
