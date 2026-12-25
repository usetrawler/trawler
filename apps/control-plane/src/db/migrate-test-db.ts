import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { onServer } from "./test-db.ts";

const ROOT = join(import.meta.dirname, "../../../..");

export function oneAtATime<T>(work: () => Promise<T>, lock = "trawler test migrations"): Promise<T> {
  return onServer(async (c) => {
    await c.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [lock]);
    return work();
  });
}

export async function migrateTestDb(name: string, target?: string): Promise<void> {
  const args = ["compose", "run", "--rm", "-e", `FLYWAY_URL=jdbc:postgresql://postgres:5432/${name}`, "flyway", "migrate", "-q", ...(target ? [`-target=${target}`] : [])];
  await oneAtATime(() => promisify(execFile)("docker", args, { cwd: ROOT }));
}
