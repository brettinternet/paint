import {
  MAX_POINTS,
  type PaintDoc,
  parseAuthor,
  SHAPE_TYPES,
  type Shape,
  TEXT_FONTS,
} from "../doc";

// Who is here and what they are doing (SPEC "Networking"). None of it touches the document: the
// cursor, viewport center, and drafts travel on the ephemeral `live` action, name and color on
// Trystero user state. Presence is keyed by peer (one tab); names are keyed by user.

/** A name, a palette index, and whether it is an agent: voluntary disclosure, not authentication. */
export type Identity = { name: string; color: number; agent?: true };

/** Palette indices a person can be: every color but black, the greys, and white. */
export const PERSON_COLORS: readonly number[] = [2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15];

/** Remote cursor sprites a peer may advertise on `live`. */
export const CURSOR_KINDS = [
  "arrow",
  "pencil",
  "laser",
  "brush",
  "spray",
  "fill",
  "eraser",
  "text",
  "stamp",
] as const;

export type CursorKind = (typeof CURSOR_KINDS)[number];

const CURSOR_KIND_SET: ReadonlySet<string> = new Set(CURSOR_KINDS);

/** One `live` message. An absent field is unchanged. */
export type Live = {
  /** Cursor in world px, or null when hidden. */
  c?: [number, number] | null;
  /** Tool cursor sprite to show at `c`. */
  u?: CursorKind;
  /** Viewport center in world px. */
  v?: [number, number];
  /** Replaces the drafts. */
  d?: Shape[];
  /** Points (relative to its origin) appended to the last draft. */
  a?: number[];
  /** Ends the drafts. They stay until every listed shape is in the document; none means cancel. */
  e?: string[];
  /** A reaction: an emoji sent up from a world point. */
  r?: [emoji: string, x: number, y: number];
  /** World points (x, y, …) starting a new laser stroke. */
  L?: number[];
  /** World points appended to the current laser stroke. */
  l?: number[];
  /** The chat text beside the cursor, or null when closed. */
  t?: string | null;
};

/** Laser points in world px (x, y, …) and when each arrived (performance.now() ms). */
export type LaserStroke = { points: number[]; times: number[] };

/** A reaction to show: from this tab when `peer` is undefined. */
export type Reaction = { emoji: string; x: number; y: number; peer?: string | undefined };

export type PresenceTransport = {
  /** Sends to one peer, or to every peer when `peer` is omitted. */
  send(message: Live, peer?: string): void;
  onMessage(fn: (message: unknown, peer: string, user: string) => void): void;
  onPeerJoin(fn: (peer: string, user: string) => void): void;
  onPeerLeave(fn: (peer: string) => void): void;
};

export type Person = {
  readonly peer: string;
  readonly name: string;
  readonly color: number;
  readonly agent?: true | undefined;
  readonly cursor?: readonly [number, number] | undefined;
  readonly cursorKind?: CursorKind | undefined;
  readonly view?: readonly [number, number] | undefined;
  /** Where the cursor last was, kept after it hides: a touch's last contact. */
  readonly last?: readonly [number, number] | undefined;
  /** Chat text to show beside the cursor. Plain text, never markup. */
  readonly chat?: string | undefined;
};

/** This tab's submitted chat bubble as shown locally beside its own cursor or last anchor. */
export type SelfChat = {
  readonly name: string;
  readonly color: number;
  readonly agent?: true | undefined;
  readonly at: readonly [number, number];
  /** True while anchored to an active pointer on the canvas (mouse hover or touch contact). */
  readonly pointer: boolean;
  readonly chat: string;
};

type Remote = {
  user: string;
  cursor?: [number, number] | undefined;
  cursorKind?: CursorKind | undefined;
  view?: [number, number] | undefined;
  last?: [number, number] | undefined;
  laser: LaserStroke[];
  chat?: string | undefined;
  chatted: number;
  drafts: Shape[];
  /** Committed shapes the ended drafts wait for. */
  ending?: string[] | undefined;
  /** When the last message, and the last draft message, arrived. */
  seen: number;
  drafted: number;
  /** Admits this peer's reactions. */
  react: () => boolean;
};

/** At most 30 messages per second. */
export const SEND_MS = 34;
/** A draft whose peer is silent this long is dropped; an end waiting this long gives up. */
export const SILENT_MS = 5000;
/** While a draft is open an otherwise idle sender says it is still here this often. */
const KEEPALIVE_MS = 2000;
const MAX_DRAFTS = 256;
/** Reactions one peer may send, and this tab accepts from one peer, per second. */
export const MAX_REACTIONS = 5;
/** Longer than any emoji grapheme cluster the table has. */
const MAX_EMOJI = 32;
/** How long a laser point shows (ms), and the most points of one person's laser kept. */
export const LASER_MS = 1500;
export const MAX_LASER = 512;
/** Chat closes this long after the last keystroke (ms); text past MAX_CHAT is cut off. */
export const CHAT_MS = 8000;
export const MAX_CHAT = 80;
/** The largest coordinate accepted from a peer: keeps a malicious draft from stalling the rasterizer. */
export const MAX_COORD = 1 << 20;

const coord = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_COORD;

/** A world point within MAX_COORD, or undefined. */
export function point(v: unknown): [number, number] | undefined {
  return Array.isArray(v) && v.length === 2 && coord(v[0]) && coord(v[1])
    ? [v[0], v[1]]
    : undefined;
}

function points(v: unknown, room: number): number[] | undefined {
  if (!Array.isArray(v) || v.length % 2 || v.length > room || !v.every(coord)) return undefined;
  return v.map(Math.round);
}

/** Chat text as shown: one line of at most MAX_CHAT characters, or undefined when empty. */
export function chatText(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const text = [...v.slice(0, 4 * MAX_CHAT).replace(/\p{Cc}/gu, " ")]
    .slice(0, MAX_CHAT)
    .join("")
    .trim();
  return text || undefined;
}

/** Adds world points (x, y, …) arriving at `t`, as a new stroke when `start`; keeps the newest MAX_LASER. */
function addLaser(trail: LaserStroke[], points: readonly number[], start: boolean, t: number) {
  let stroke = trail.at(-1);
  if (start || !stroke) {
    stroke = { points: [], times: [] };
    trail.push(stroke);
  }
  for (let i = 0; i + 1 < points.length; i += 2) {
    stroke.points.push(points[i] as number, points[i + 1] as number);
    stroke.times.push(t);
  }
  let extra = trail.reduce((n, s) => n + s.times.length, 0) - MAX_LASER;
  while (extra > 0 && trail[0]) {
    const first = trail[0];
    const k = Math.min(extra, first.times.length);
    first.points.splice(0, 2 * k);
    first.times.splice(0, k);
    extra -= k;
    if (!first.times.length) trail.shift();
  }
}

/** Drops points older than LASER_MS, and emptied strokes; returns whether any went. */
function fadeLaser(trail: LaserStroke[], now: number): boolean {
  let dropped = false;
  for (const s of trail) {
    let k = 0;
    while (k < s.times.length && now - (s.times[k] as number) >= LASER_MS) k++;
    if (!k) continue;
    s.points.splice(0, 2 * k);
    s.times.splice(0, k);
    dropped = true;
  }
  for (let i = trail.length - 1; i >= 0; i--) if (!trail[i]?.times.length) trail.splice(i, 1);
  return dropped;
}

const NUMBER_KEYS = [
  "x",
  "y",
  "w",
  "h",
  "stroke",
  "fill",
  "width",
  "size",
  "seed",
  "scale",
] as const;
const TYPES: ReadonlySet<string> = new Set(SHAPE_TYPES);
const FONTS: ReadonlySet<string> = new Set(TEXT_FONTS);

/** A peer's draft as the renderer can safely draw it, or undefined. */
function draftShape(v: unknown): Shape | undefined {
  if (!v || typeof v !== "object") return undefined;
  const s = v as Record<string, unknown>;
  if (
    typeof s.type !== "string" ||
    s.type === "image" ||
    !TYPES.has(s.type) ||
    !coord(s.x) ||
    !coord(s.y)
  ) {
    return undefined;
  }
  const out: Record<string, unknown> = { id: "draft", z: 0, type: s.type };
  for (const key of NUMBER_KEYS) if (coord(s[key])) out[key] = Math.round(s[key] as number);
  for (const key of ["brush", "tip", "sticker"] as const) {
    if (typeof s[key] === "string") out[key] = s[key];
  }
  if (typeof s.font === "string" && FONTS.has(s.font)) out.font = s.font;
  if ("points" in s) {
    const p = points(s.points, 2 * MAX_POINTS);
    if (!p) return undefined;
    out.points = p;
  }
  return out as Shape;
}

/** A user's name, color, and agent flag as shown, whatever they sent. */
export function identityOf(v: unknown): Identity | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { color } = v as Record<string, unknown>;
  if (typeof color !== "number" || !PERSON_COLORS.includes(color)) return undefined;
  const author = parseAuthor(v);
  return author && { ...author, color };
}

/**
 * Strips binary payloads (`image`, `spans`) before streaming drafts over the ephemeral `live`
 * channel. Pictures travel as lightweight grey wireframe boxes while dragged; only `(x, y)` is
 * patched in Yjs on drop.
 */
export function wireDrafts(shapes: readonly Shape[]): Shape[] {
  return shapes.map((s) => {
    if (s.type === "image") {
      return {
        id: s.id,
        z: s.z,
        type: "rect",
        x: s.x,
        y: s.y,
        w: s.w ?? 0,
        h: s.h ?? 0,
        stroke: 1,
        width: 1,
      };
    }
    const { image: _image, spans: _spans, ...rest } = s;
    return rest.points ? { ...rest, points: rest.points.slice() } : { ...rest };
  });
}

const copy = wireDrafts;

const sameShape = (a: Shape, b: Shape) =>
  JSON.stringify({ ...a, points: 0 }) === JSON.stringify({ ...b, points: 0 });

/** The points added to the end of `before`, if `after` only grew; else undefined. */
function appended(before: Shape, after: Shape): number[] | undefined {
  const p = before.points;
  const q = after.points;
  if (!p || !q || q.length <= p.length || !sameShape(before, after)) return undefined;
  for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return undefined;
  return q.slice(p.length);
}

/** A sliding one-second window: whether another event fits now, counting it if so. */
function rateLimit(now: () => number): () => boolean {
  const times: number[] = [];
  return () => {
    const t = now();
    while (times.length && t - (times[0] as number) >= 1000) times.shift();
    if (times.length >= MAX_REACTIONS) return false;
    times.push(t);
    return true;
  };
}

const fallback: Identity = { name: "Guest", color: 6 };

/**
 * This tab's presence and everyone else's. Local input (cursor, viewport, drafts) is set here and
 * sent on every connected transport, at most every SEND_MS and only when something changed.
 */
export class Presence {
  private cursor: [number, number] | null = null;
  private last: [number, number] | undefined;
  private cursorKind: CursorKind = "arrow";
  private view: [number, number] | undefined;
  private drafts: readonly Shape[] = [];
  /** This tab's laser as shown here. */
  private readonly trail: LaserStroke[] = [];
  /** The current laser stroke's newest points, for sending; `laserBase` points came before them. */
  private laserId = 0;
  private laserPoints: number[] = [];
  private laserBase = 0;
  private chat: string | null = null;
  private chatVersion = 0;
  private chatShown = false;
  private chatAllowed = true;
  private readonly flushes = new Set<() => void>();
  private readonly sends = new Set<(message: Live) => void>();
  private readonly reactionListeners = new Set<(reaction: Reaction) => void>();
  private readonly canReact: () => boolean;
  private readonly connections = new Set<{
    remotes: Map<string, Remote>;
    users: Map<string, Identity>;
  }>();
  private readonly listeners = new Set<() => void>();
  private readonly identityListeners = new Set<(identity: Identity) => void>();

  constructor(
    public identity: Identity,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.canReact = rateLimit(now);
  }

  setIdentity(identity: Identity): void {
    this.identity = identity;
    for (const fn of this.identityListeners) fn(identity);
    if (this.chatShown && this.chat) this.changed();
  }

  onIdentity(fn: (identity: Identity) => void): () => void {
    this.identityListeners.add(fn);
    return () => this.identityListeners.delete(fn);
  }

  /** The local cursor in world px, or null when it is hidden. */
  setCursor(cursor: [number, number] | null): void {
    this.cursor = cursor;
    if (cursor) this.last = cursor;
    this.changedLocal();
    if (this.chatShown && this.chat) this.changed();
  }

  /** Clears the local cursor and its remembered last position (e.g. on room switch). */
  clearCursor(): void {
    const wasShown = this.chatShown && this.chat !== null;
    this.cursor = null;
    this.last = undefined;
    this.changedLocal();
    if (wasShown) this.changed();
  }

  /** The local tool cursor shown to peers. */
  setCursorKind(kind: CursorKind): void {
    if (kind === this.cursorKind) return;
    this.cursorKind = kind;
    this.changedLocal();
  }

  /** The local viewport center in world px. */
  setView(center: [number, number]): void {
    this.view = center;
    this.changedLocal();
    if (this.chatShown && this.chat && !this.cursor && !this.last) this.changed();
  }

  /** The local tool's drafts. They may be mutated in place before the next call. */
  setDrafts(shapes: readonly Shape[]): void {
    this.drafts = shapes;
    this.changedLocal();
  }

  /**
   * Adds world points to this tab's laser, as a new stroke when `start`. Each shows here and on
   * every peer for LASER_MS, and nothing is stored.
   */
  laser(points: readonly (readonly [number, number])[], start: boolean): void {
    if (!points.length) return;
    const flat = points.flat();
    if (start) {
      this.laserId++;
      this.laserPoints = [];
      this.laserBase = 0;
    }
    this.laserPoints.push(...flat);
    const extra = this.laserPoints.length - 2 * MAX_LASER;
    if (extra > 0) {
      this.laserPoints.splice(0, extra);
      this.laserBase += extra / 2;
    }
    addLaser(this.trail, flat, start, this.now());
    this.changedLocal();
    this.changed();
  }

  /**
   * This tab's chat text, shown beside its cursor on every peer, or null to close it. Pass
   * `refresh: true` to resend the current text and reset peers' expiry timer (e.g. on Enter).
   */
  setChat(text: string | null, refresh = false): void {
    const next = (this.chatAllowed && chatText(text)) || null;
    if (next === this.chat && (!refresh || !next)) return;
    const wasShown = this.chatShown && this.chat !== null;
    this.chat = next;
    if (!next) this.chatShown = false;
    this.chatVersion++;
    this.changedLocal();
    if (wasShown || (this.chatShown && next !== null)) this.changed();
  }

  /** Whether to show this tab's active chat locally beside its own cursor (once submitted). */
  setChatShown(shown: boolean): void {
    const next = shown && this.chat !== null;
    if (next === this.chatShown) return;
    this.chatShown = next;
    this.changed();
  }

  /** This tab's submitted chat bubble to show locally, or undefined while typing or closed. */
  selfChat(): SelfChat | undefined {
    if (!this.chatShown || !this.chat) return undefined;
    const at = this.cursor ?? this.last ?? this.view;
    if (!at) return undefined;
    const { name, color, agent } = this.identity;
    return { name, color, agent, at, pointer: this.cursor !== null, chat: this.chat };
  }

  /** Turns chat off (the public lobby) or on: off closes this tab's and drops everyone's. */
  setChatAllowed(allowed: boolean): void {
    this.chatAllowed = allowed;
    if (allowed) return;
    this.setChat(null);
    for (const { remotes } of this.connections) {
      for (const r of remotes.values()) r.chat = undefined;
    }
    this.changed();
  }

  /** Every laser here with its owner's palette color, this tab's first. Faded points are gone. */
  lasers(): { color: number; strokes: readonly LaserStroke[] }[] {
    const now = this.now();
    fadeLaser(this.trail, now);
    const out = this.trail.length ? [{ color: this.identity.color, strokes: this.trail }] : [];
    for (const { remotes, users } of this.connections) {
      for (const r of remotes.values()) {
        fadeLaser(r.laser, now);
        if (r.laser.length)
          out.push({ color: (users.get(r.user) ?? fallback).color, strokes: r.laser });
      }
    }
    return out;
  }

  /**
   * Shows `emoji` floating up from world point (x, y) here and on every peer, at most
   * MAX_REACTIONS a second; returns whether it went.
   */
  react(emoji: string, x: number, y: number): boolean {
    if (!this.canReact()) return false;
    const reaction: Reaction = { emoji, x, y };
    for (const fn of this.reactionListeners) fn(reaction);
    for (const send of this.sends) send({ r: [emoji, x, y] });
    return true;
  }

  /** Calls `fn` for every reaction, this tab's and everyone else's. */
  onReaction(fn: (reaction: Reaction) => void): () => void {
    this.reactionListeners.add(fn);
    return () => this.reactionListeners.delete(fn);
  }

  /** Everyone else here, in arrival order. */
  people(): Person[] {
    const out: Person[] = [];
    for (const { remotes, users } of this.connections) {
      for (const [peer, r] of remotes) {
        const { name, color, agent } = users.get(r.user) ?? fallback;
        out.push({
          peer,
          name,
          color,
          agent,
          cursor: r.cursor,
          cursorKind: r.cursorKind,
          view: r.view,
          last: r.last,
          chat: r.chat,
        });
      }
    }
    return out;
  }

  /** Every peer's drafts. */
  remoteDrafts(): Shape[] {
    const out: Shape[] = [];
    for (const { remotes } of this.connections) {
      for (const r of remotes.values()) out.push(...r.drafts);
    }
    return out;
  }

  /** Calls `fn` after anything about other people changes. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Shares presence over `transport` for `doc`'s room until the returned `stop`. `identify` records
   * a user's name and color as their user state reports it, or forgets it.
   */
  connect(
    doc: PaintDoc,
    transport: PresenceTransport,
  ): { identify(user: string, identity: unknown): void; stop(): void } {
    const remotes = new Map<string, Remote>();
    const users = new Map<string, Identity>();
    const connection = { remotes, users };
    this.connections.add(connection);
    const changed = () => this.changed();

    // What peers last heard from this tab.
    let sentCursor: [number, number] | null = null;
    let sentCursorKind = this.cursorKind;
    let sentView: [number, number] | undefined;
    let sentDrafts: Shape[] = [];
    // A stroke drawn before this connection is not news to it.
    let sentLaserId = this.laserId;
    /** Points of the current laser stroke sent, counting those before `laserPoints`. */
    let sentLaser = this.laserBase + this.laserPoints.length / 2;
    let sentChat: string | null = null;
    let sentChatVersion = this.chatVersion;
    /** Shapes this tab committed while its drafts were open. */
    const committed = new Set<string>();
    let lastSend = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const send = (message: Live, peer?: string) => {
      transport.send(message, peer);
      if (!peer) lastSend = this.now();
    };

    const flush = () => {
      timer = undefined;
      if (stopped) return;
      const message: Live = {};
      const c = this.cursor;
      if (c?.[0] !== sentCursor?.[0] || c?.[1] !== sentCursor?.[1]) message.c = c;
      if (this.cursorKind !== sentCursorKind) message.u = this.cursorKind;
      const v = this.view;
      if (v && (v[0] !== sentView?.[0] || v[1] !== sentView?.[1])) message.v = v;
      const drafts = this.drafts;
      if (!drafts.length) {
        if (sentDrafts.length) message.e = [...committed];
        committed.clear();
      } else {
        const last = drafts.length - 1;
        const extra =
          drafts.length === sentDrafts.length &&
          drafts.every((s, i) => i === last || sameShape(s, sentDrafts[i] as Shape)) &&
          appended(sentDrafts[last] as Shape, drafts[last] as Shape);
        if (extra) message.a = extra;
        else if (JSON.stringify(drafts) !== JSON.stringify(sentDrafts)) message.d = copy(drafts);
      }
      const laser = this.laserPoints;
      if (this.laserId !== sentLaserId) message.L = laser.slice();
      else if (sentLaser < this.laserBase + laser.length / 2) {
        message.l = laser.slice(Math.max(0, 2 * (sentLaser - this.laserBase)));
      }
      if (this.chat !== sentChat || this.chatVersion !== sentChatVersion) message.t = this.chat;
      if (Object.keys(message).length === 0) return;
      sentCursor = c && [c[0], c[1]];
      sentCursorKind = this.cursorKind;
      sentView = v && [v[0], v[1]];
      sentDrafts = copy(drafts);
      sentLaserId = this.laserId;
      sentLaser = this.laserBase + laser.length / 2;
      sentChat = this.chat;
      sentChatVersion = this.chatVersion;
      send(message);
    };
    const schedule = () => {
      if (!timer && !stopped) {
        timer = setTimeout(flush, Math.max(0, lastSend + SEND_MS - this.now()));
      }
    };
    this.flushes.add(schedule);
    const sendNow = (message: Live) => {
      if (!stopped) send(message);
    };
    this.sends.add(sendNow);

    const unsubscribe = doc.subscribe(({ added, changed: edited, local }) => {
      if (local && this.drafts.length) for (const id of [...added, ...edited]) committed.add(id);
      let dropped = false;
      for (const r of remotes.values()) dropped = settle(r) || dropped;
      if (dropped) changed();
    });

    /** Drops ended drafts once their shapes are in the document; returns whether it did. */
    const settle = (r: Remote): boolean => {
      if (!r.ending?.every((id) => doc.get(id))) return false;
      r.drafts = [];
      r.ending = undefined;
      return true;
    };

    const remote = (peer: string, user: string): Remote => {
      let r = remotes.get(peer);
      if (!r) {
        r = {
          user,
          drafts: [],
          seen: this.now(),
          drafted: this.now(),
          laser: [],
          chatted: 0,
          react: rateLimit(this.now),
        };
        remotes.set(peer, r);
      }
      return r;
    };

    transport.onPeerJoin((peer, user) => {
      if (stopped) return;
      remote(peer, user);
      const hello: Live = { c: this.cursor };
      if (this.cursorKind !== "arrow") hello.u = this.cursorKind;
      if (this.view) hello.v = this.view;
      if (this.drafts.length) hello.d = copy(this.drafts);
      if (this.chat) hello.t = this.chat;
      send(hello, peer);
      changed();
    });

    transport.onPeerLeave((peer) => {
      if (stopped || !remotes.delete(peer)) return;
      changed();
    });

    transport.onMessage((raw, peer, user) => {
      if (stopped || !raw || typeof raw !== "object" || Array.isArray(raw)) return;
      const m = raw as Record<string, unknown>;
      const r = remote(peer, user);
      const now = this.now();
      r.seen = now;
      if (m.c === null) r.cursor = undefined;
      else if (m.c !== undefined) r.cursor = point(m.c) ?? r.cursor;
      if (r.cursor) r.last = r.cursor;
      if (typeof m.u === "string" && CURSOR_KIND_SET.has(m.u)) r.cursorKind = m.u as CursorKind;
      if (m.v !== undefined) r.view = point(m.v) ?? r.view;
      if (Array.isArray(m.d)) {
        r.drafts = m.d
          .slice(0, MAX_DRAFTS)
          .map(draftShape)
          .filter((s) => s !== undefined);
        r.ending = undefined;
        r.drafted = now;
      }
      const tail = r.drafts.at(-1);
      if (m.a !== undefined && tail?.points) {
        const extra = points(m.a, 2 * MAX_POINTS - tail.points.length);
        if (extra) tail.points = [...tail.points, ...extra];
        r.drafted = now;
      }
      if (Array.isArray(m.e)) {
        r.ending = m.e.filter((id): id is string => typeof id === "string").slice(0, MAX_DRAFTS);
        r.drafted = now;
        settle(r);
      }
      const reaction = Array.isArray(m.r) && m.r;
      if (reaction && typeof reaction[0] === "string" && reaction[0].length <= MAX_EMOJI) {
        const at = point(reaction.slice(1));
        if (at && r.react()) {
          const event: Reaction = { emoji: reaction[0], x: at[0], y: at[1], peer };
          for (const fn of this.reactionListeners) fn(event);
        }
      }
      for (const [key, start] of [
        ["L", true],
        ["l", false],
      ] as const) {
        const laser = points(m[key], 2 * MAX_LASER);
        if (laser?.length) addLaser(r.laser, laser, start, now);
      }
      // Off in the lobby, so strangers cannot put text on each other's screens.
      if (m.t !== undefined) {
        r.chat = this.chatAllowed ? chatText(m.t) : undefined;
        r.chatted = now;
      }
      changed();
    });

    const sweep = setInterval(() => {
      const now = this.now();
      if (this.drafts.length && now - lastSend >= KEEPALIVE_MS) send({});
      let dropped = false;
      for (const r of remotes.values()) {
        if (r.chat && now - r.chatted >= CHAT_MS) {
          r.chat = undefined;
          dropped = true;
        }
        dropped = fadeLaser(r.laser, now) || dropped;
        const stale = now - (r.ending ? r.drafted : r.seen) >= SILENT_MS;
        if (r.drafts.length && stale) {
          r.drafts = [];
          r.ending = undefined;
          dropped = true;
        }
      }
      if (dropped) changed();
    }, 1000);

    return {
      identify: (user, identity) => {
        if (stopped) return;
        const value = identityOf(identity);
        if (value) users.set(user, value);
        else users.delete(user);
        changed();
      },
      stop: () => {
        stopped = true;
        clearTimeout(timer);
        clearInterval(sweep);
        unsubscribe();
        this.flushes.delete(schedule);
        this.sends.delete(sendNow);
        this.connections.delete(connection);
        changed();
      },
    };
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  private changedLocal(): void {
    for (const schedule of this.flushes) schedule();
  }
}

/** A participant on the relay: who, where it works, and an optional status beside its cursor. */
export type RelayPresence = Identity & {
  /** World px, or null when hidden. */
  cursor?: [number, number] | null;
  /** Viewport center in world px. */
  view?: [number, number];
  chat?: string;
};

/**
 * People the relay carries (headless agents), fed into `presence` as one more transport with
 * peer ids `relay:<from>`. Browsers only listen: they never publish to the relay, so nobody is
 * listed twice.
 *
 * The relay replays a socket's stored payload to every joiner, so a status passes on only when
 * it differs from that socket's previous payload; the publisher removes it after CHAT_MS.
 */
export function relayPeople(
  presence: Presence,
  doc: PaintDoc,
): {
  update(from: string, person: RelayPresence | undefined): void;
  count(): number;
  stop(): void;
} {
  type Handler<A extends unknown[]> = (...args: A) => void;
  let onMessage: Handler<[unknown, string, string]> = () => {};
  let onJoin: Handler<[string, string]> = () => {};
  let onLeave: Handler<[string]> = () => {};
  const connection = presence.connect(doc, {
    send: () => {},
    onMessage: (fn) => {
      onMessage = fn;
    },
    onPeerJoin: (fn) => {
      onJoin = fn;
    },
    onPeerLeave: (fn) => {
      onLeave = fn;
    },
  });
  /** Each known peer's last status. */
  const chats = new Map<string, string | undefined>();

  return {
    update(from, person) {
      const peer = `relay:${from}`;
      if (!person) {
        if (!chats.delete(peer)) return;
        onLeave(peer);
        connection.identify(peer, undefined);
        return;
      }
      const known = chats.has(peer);
      const message: Live = { c: person.cursor ? [...person.cursor] : null };
      if (person.view) message.v = [...person.view];
      if (person.chat !== (known ? chats.get(peer) : undefined)) message.t = person.chat ?? "";
      chats.set(peer, person.chat);
      connection.identify(peer, person);
      if (!known) onJoin(peer, peer);
      onMessage(message, peer, peer);
    },
    count: () => chats.size,
    stop: () => {
      chats.clear();
      connection.stop();
    },
  };
}
