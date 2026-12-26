import { expect, test } from "bun:test";
import {
  base58Decode,
  base58Encode,
  deriveName,
  formatHash,
  newRoomId,
  nextStrategyHash,
  parseHash,
  roomFromHash,
  strategyFromHash,
} from "./room";

test("generated ids are base58 for 32 random bytes and do not repeat", () => {
  const ids = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const id = newRoomId();
    expect(id).toMatch(/^[1-9A-HJ-NP-Za-km-z]{40,44}$/);
    expect(base58Decode(id).length).toBe(32);
    ids.add(id);
  }
  expect(ids.size).toBe(1000);
});

test("base58 keeps leading zero bytes", () => {
  const bytes = new Uint8Array(32);
  bytes[31] = 1;
  expect(base58Encode(bytes)).toBe(`${"1".repeat(31)}2`);
  expect(base58Decode(base58Encode(bytes))).toEqual(bytes);
});

test("hash parsing round-trips the id and unknown keys", () => {
  const hash = "#room=standup%20team&via=torrent&x=a%26b";
  const params = parseHash(hash);
  expect(params.get("room")).toBe("standup team");
  expect(params.get("via")).toBe("torrent");
  expect(params.get("x")).toBe("a&b");
  expect(formatHash(params)).toBe(hash);
  expect(roomFromHash(hash)).toEqual({ id: "standup team" });
});

test("a missing, empty, or overlong id yields a new room that keeps the other keys", () => {
  for (const hash of ["", "#", "#via=mqtt", "#room=&via=mqtt", `#room=${"a".repeat(129)}`]) {
    const { id, replace } = roomFromHash(hash);
    expect(base58Decode(id).length).toBe(32);
    const params = parseHash(replace ?? "");
    expect(params.get("room")).toBe(id);
    if (hash.includes("via")) expect(params.get("via")).toBe("mqtt");
  }
  expect(roomFromHash(`#room=${"a".repeat(128)}`).replace).toBeUndefined();
});

test("derived names are stable per id, differ per purpose, and never contain the id", async () => {
  for (const id of [newRoomId(), "standup"]) {
    const db = await deriveName(id, "indexeddb");
    expect(await deriveName(id, "indexeddb")).toBe(db);
    expect(await deriveName(id, "relay-room")).not.toBe(db);
    expect(await deriveName(`${id}x`, "indexeddb")).not.toBe(db);
    expect(db).not.toContain(id);
  }
});

test("via pins a strategy, falls back to Nostr, and cycles back to a link without via", () => {
  expect(strategyFromHash("#room=a")).toBe("nostr");
  expect(strategyFromHash("#room=a&via=mqtt")).toBe("mqtt");
  expect(strategyFromHash("#room=a&via=carrier-pigeon")).toBe("nostr");
  expect(nextStrategyHash("#room=a&x=1")).toBe("#room=a&x=1&via=torrent");
  expect(nextStrategyHash("#room=a&via=torrent&x=1")).toBe("#room=a&via=mqtt&x=1");
  expect(nextStrategyHash("#room=a&via=mqtt&x=1")).toBe("#room=a&x=1");
});
