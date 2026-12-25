import { sql } from "kysely";
import type { Database } from "../db/index.ts";
import { asSystem } from "../db/tenancy.ts";
import { logError } from "../server/log.ts";
import type { ArtifactStore } from "./store.ts";

export const RETENTION_DAYS = 30;
export const DISCARD_GRACE_MINUTES = 10;
export const MAX_FAILURES_PER_RUN = 10;

type StoredFile = { id: string; storage_key: string };

async function removeFiles(store: ArtifactStore, batch: number, failure: string, next: (failed: string[]) => Promise<StoredFile[]>, forget: (id: string) => Promise<number>): Promise<number> {
  const failed: string[] = [];
  let firstFailure: unknown;
  let removed = 0;
  while (failed.length < MAX_FAILURES_PER_RUN) {
    const rows = await next(failed);
    for (const row of rows) {
      try {
        await store.remove(row.storage_key);
      } catch (err) {
        failed.push(row.id);
        firstFailure ??= err;
        if (failed.length >= MAX_FAILURES_PER_RUN) break;
        continue;
      }
      removed += await forget(row.id);
    }
    if (rows.length < batch) break;
  }
  if (failed.length > 0) await logError(failure, { failed: failed.length, err: firstFailure });
  return removed;
}

export function removeExpiredArtifacts(db: Database, store: ArtifactStore, { batch = 100 }: { batch?: number } = {}): Promise<number> {
  return removeFiles(store, batch, "expired artifacts could not be deleted",
    (failed) => asSystem(db, (tx) => {
      let expired = tx
        .selectFrom("artifacts")
        .select(["id", "storage_key"])
        .where((eb) => eb.or([
          eb("created_at", "<", sql<Date>`now() - make_interval(days => ${RETENTION_DAYS})`),
          eb("discarded_at", "<", sql<Date>`now() - make_interval(mins => ${DISCARD_GRACE_MINUTES})`),
          eb.and([eb("stored_at", "is", null), eb("created_at", "<", sql<Date>`now() - make_interval(mins => ${DISCARD_GRACE_MINUTES})`)]),
        ]))
        .orderBy("created_at")
        .limit(batch);
      if (failed.length > 0) expired = expired.where("id", "not in", failed);
      return expired.execute();
    }),
    async (id) => Number((await asSystem(db, (tx) => tx.deleteFrom("artifacts").where("id", "=", id).executeTakeFirst())).numDeletedRows));
}

export function removeFilesOfDeletedProjects(db: Database, store: ArtifactStore, { batch = 100 }: { batch?: number } = {}): Promise<number> {
  return removeFiles(store, batch, "files of deleted projects could not be deleted",
    (failed) => asSystem(db, (tx) => {
      let queued = tx
        .selectFrom("files_to_remove")
        .select(["storage_key as id", "storage_key"])
        .where("queued_at", "<", sql<Date>`now() - make_interval(mins => ${DISCARD_GRACE_MINUTES})`)
        .orderBy("queued_at")
        .limit(batch);
      if (failed.length > 0) queued = queued.where("storage_key", "not in", failed);
      return queued.execute();
    }),
    async (key) => Number((await asSystem(db, (tx) => tx.deleteFrom("files_to_remove").where("storage_key", "=", key).executeTakeFirst())).numDeletedRows));
}
