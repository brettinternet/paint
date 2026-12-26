import { expect, test } from "bun:test";
import { ROOM_TTL_MS, staleRooms } from "./persist";

test("rooms unopened for 90 days are pruned, the current room never is", () => {
  const now = Date.UTC(2027, 0, 1);
  const day = 24 * 60 * 60 * 1000;
  expect(ROOM_TTL_MS).toBe(90 * day);
  const index = {
    fresh: now - day,
    edge: now - 90 * day,
    old: now - 90 * day - 1,
    ancient: now - 400 * day,
    current: now - 400 * day,
  };
  expect(staleRooms(index, now, "current").sort()).toEqual(["ancient", "old"]);
  expect(staleRooms(index, now + 90 * day, "current").sort()).toEqual([
    "ancient",
    "edge",
    "fresh",
    "old",
  ]);
});
