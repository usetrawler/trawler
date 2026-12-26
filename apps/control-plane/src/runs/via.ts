export interface RunVia {
  kind: "mcp";
  client: string;
  clientHost: string | null;
  person: string;
  grant: string;
}

export type ShownVia = Omit<RunVia, "grant">;

export type RunOrigin = "app" | "api" | "mcp";
export const RUN_ORIGINS: Array<[RunOrigin | "any", string]> = [["any", "Any"], ["app", "In the app"], ["api", "API token"], ["mcp", "MCP"]];

export function viaOf(json: unknown): ShownVia | null {
  if (!json || typeof json !== "object") return null;
  const via = json as Record<string, unknown>;
  if (via.kind !== "mcp" || typeof via.client !== "string" || typeof via.person !== "string") return null;
  return { kind: "mcp", client: via.client, clientHost: typeof via.clientHost === "string" ? via.clientHost : null, person: via.person };
}

export const viaClient = (via: ShownVia): string => (via.clientHost ? `${via.client} (${via.clientHost})` : via.client);

export const viaLabel = (via: ShownVia): string => `started by ${via.person} from ${viaClient(via)}`;

export function originOf(createdBy: string, startedVia: unknown): RunOrigin {
  if (viaOf(startedVia) || createdBy.startsWith("mcp:")) return "mcp";
  return createdBy.startsWith("api-token:") ? "api" : "app";
}
