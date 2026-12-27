import { describe, expect, test } from "bun:test";
import * as Y from "yjs";
import { PaintDoc } from "../doc";
import { CATCHUP_MS, createActivity, MAX_ACTIVITY, notice, summary } from "./activity";

/** A feed on a fake clock with no one else here; `peers` stand in for presence. */
function setup() {
  const clock = { t: 1_000_000 };
  let peopleChanged = () => {};
  const people: { peer: string; name: string; agent?: true }[] = [];
  const feed = createActivity({
    identity: () => ({ name: "Ada" }),
    people: () => people,
    onPeople: (fn) => {
      peopleChanged = fn;
      return () => {};
    },
    now: () => clock.t,
  });
  const join = (peer: string, name: string, agent?: true) => {
    people.push(agent ? { peer, name, agent } : { peer, name });
    peopleChanged();
  };
  return { clock, feed, join };
}

/** Applies what `doc` lacks from `from`, as a peer's sync does. */
const sync = (from: PaintDoc, doc: PaintDoc) =>
  Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(from.ydoc, Y.encodeStateVector(doc.ydoc)), {});

const rect = (x: number) => ({ type: "rect" as const, x, y: 0, w: 10, h: 10, stroke: 0 });
const loaded = Promise.resolve();

describe("activity feed", () => {
  test("keeps the newest batches up to the cap", async () => {
    const { clock, feed } = setup();
    const doc = new PaintDoc();
    feed.open(doc, loaded);
    await loaded;
    for (let i = 0; i < MAX_ACTIVITY + 5; i++) {
      clock.t += 5000;
      doc.add(rect(i * 20));
    }
    const entries = feed.entries();
    expect(entries.length).toBe(MAX_ACTIVITY);
    expect(entries[0]?.bounds?.x0).toBe((MAX_ACTIVITY + 4) * 20);
    expect(entries[0]?.author).toEqual({ name: "Ada" });
    expect(entries[0]?.local).toBe(true);
  });

  test("leaves out stored state and catch-up sync, then records a peer's agent batch", async () => {
    const { clock, feed, join } = setup();
    const peer = new PaintDoc();
    peer.add(rect(0));
    const doc = new PaintDoc();
    let resolve = () => {};
    const stored = new Promise<void>((r) => (resolve = r));
    const remote: string[] = [];
    feed.onRemote((entry, bounds) => remote.push(`${notice(entry)} ${JSON.stringify(bounds)}`));
    feed.open(doc, stored);
    // Stored state applies before loading resolves.
    sync(peer, doc);
    resolve();
    await stored;
    // The peer arrives and catches this tab up.
    peer.add(rect(20));
    join("p1", "Robo", true);
    sync(peer, doc);
    expect(feed.entries()).toEqual([]);
    // This tab's own edit is in the feed but is not a remote batch.
    doc.add(rect(40));
    expect(feed.entries().length).toBe(1);
    expect(remote).toEqual([]);

    clock.t += CATCHUP_MS;
    peer.batch(() => {
      for (let i = 0; i < 3; i++) peer.add(rect(100 + i * 20));
    });
    sync(peer, doc);
    const [entry] = feed.entries();
    expect(feed.entries().length).toBe(2);
    expect(entry?.local).toBe(false);
    expect(entry?.author).toEqual({ name: "Robo", agent: true });
    expect(entry && summary(entry)).toBe("added 3 shapes");
    expect(entry?.bounds).toEqual({ x0: 100, y0: 0, x1: 150, y1: 10 });
    expect(remote).toEqual(['Robo added 3 shapes {"x0":100,"y0":0,"x1":150,"y1":10}']);
  });

  test("drops catch-up that lands just before the peer's presence", async () => {
    const { clock, feed, join } = setup();
    const doc = new PaintDoc();
    feed.open(doc, loaded);
    await loaded;
    clock.t += CATCHUP_MS;
    const peer = new PaintDoc();
    peer.add(rect(0));
    sync(peer, doc);
    expect(feed.entries().length).toBe(1);
    join("p1", "Bea");
    expect(feed.entries()).toEqual([]);
  });

  test("a room switch clears the feed and stops following the old document", async () => {
    const { feed } = setup();
    const first = new PaintDoc();
    feed.open(first, loaded);
    await loaded;
    first.add(rect(0));
    expect(feed.entries().length).toBe(1);
    const second = new PaintDoc();
    feed.open(second, loaded);
    expect(feed.entries()).toEqual([]);
    await loaded;
    first.add(rect(20));
    expect(feed.entries()).toEqual([]);
  });

  test("Select finds only the batch's shapes that still exist", async () => {
    const { clock, feed } = setup();
    const doc = new PaintDoc();
    feed.open(doc, loaded);
    await loaded;
    const ids: string[] = [];
    doc.batch(() => {
      for (let i = 0; i < 3; i++) ids.push(doc.add(rect(i * 20)));
    });
    clock.t += 5000;
    doc.remove(ids[1] as string);
    const [removal, batch] = feed.entries();
    expect(removal && summary(removal)).toBe("removed 1 shape");
    expect(batch && feed.surviving(batch).map((s) => s.id)).toEqual(ids.filter((_, i) => i !== 1));
  });
});
