import { expect, test } from "vitest";
import { oneAtATime } from "./migrate-test-db.ts";

const LOCK = "trawler lock test";

test("test migrations run one at a time, because the roles they alter belong to the whole server", async () => {
  let running = 0;
  let most = 0;
  const migration = () => oneAtATime(async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 50));
    running--;
  }, LOCK);
  await Promise.all([migration(), migration(), migration()]);
  expect(most).toBe(1);
});

test("a migration that fails lets the next one run", async () => {
  await expect(oneAtATime(async () => { throw new Error("refused"); }, LOCK)).rejects.toThrow("refused");
  expect(await oneAtATime(async () => "migrated", LOCK)).toBe("migrated");
});
