import { type Limits, PaintDoc } from "./doc";

// Room identity lives in the URL fragment (SPEC "Rooms and URLs"). The id is the room's only
// secret: never log it, and derive anything that names storage or leaves the device.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MAX_ID_LENGTH = 128;
const SALT = new TextEncoder().encode("brett.cloud/paint");
/** The well-known public room (SPEC "Public lobby"). */
export const LOBBY = "public";
const LOBBY_MAX_SHAPES = 2000;

export function base58Encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const byte of bytes) n = (n << 8n) | BigInt(byte);
  let out = "";
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out = `1${out}`;
  return out;
}

export function base58Decode(text: string): Uint8Array {
  let n = 0n;
  for (const char of text) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) throw new Error("not base58");
    n = n * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  for (; n > 0n; n >>= 8n) bytes.unshift(Number(n & 0xffn));
  for (let i = 0; i < text.length && text[i] === "1"; i++) bytes.unshift(0);
  return Uint8Array.from(bytes);
}

/** 256 random bits, base58-encoded (about 44 characters). */
export function newRoomId(): string {
  return base58Encode(crypto.getRandomValues(new Uint8Array(32)));
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** `#key=value&…` in order. Unknown keys are kept so formatting preserves them. */
export function parseHash(hash: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const part of hash.replace(/^#/, "").split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const key = decode(eq < 0 ? part : part.slice(0, eq));
    params.set(key, eq < 0 ? "" : decode(part.slice(eq + 1)));
  }
  return params;
}

export function formatHash(params: ReadonlyMap<string, string>): string {
  const parts = [...params].map(([key, value]) =>
    value ? `${encodeURIComponent(key)}=${encodeURIComponent(value)}` : encodeURIComponent(key),
  );
  return `#${parts.join("&")}`;
}

/** Whether a browser joins `id` as given; it replaces any other with a fresh room. */
export function isRoomId(id: string | undefined): id is string {
  return id !== undefined && id.length > 0 && id.length <= MAX_ID_LENGTH;
}

/** The room a hash names. Without a usable id, a new one and the hash to replace the URL with. */
export function roomFromHash(hash: string): { id: string; replace?: string } {
  const params = parseHash(hash);
  const id = params.get("room");
  if (isRoomId(id)) return { id };
  const fresh = newRoomId();
  params.set("room", fresh);
  return { id: fresh, replace: formatHash(params) };
}

/** Signaling strategies in the order "Try another network" walks them. Nostr is the default. */
export const STRATEGIES = ["nostr", "torrent", "mqtt"] as const;
export type Strategy = (typeof STRATEGIES)[number];

/** The strategy a hash pins with `via` (SPEC "Networking"); Nostr when absent or unknown. */
export function strategyFromHash(hash: string): Strategy {
  const via = parseHash(hash).get("via");
  return STRATEGIES.find((s) => s === via) ?? "nostr";
}

/** `hash` pinned to the strategy after its current one. Nostr, the default, drops `via`. */
export function nextStrategyHash(hash: string): string {
  const params = parseHash(hash);
  const next =
    STRATEGIES[(STRATEGIES.indexOf(strategyFromHash(hash)) + 1) % STRATEGIES.length] ?? "nostr";
  if (next === "nostr") params.delete("via");
  else params.set("via", next);
  return formatHash(params);
}

/** Whether `id` is the public lobby (SPEC "Public lobby"). */
export function isLobby(id: string): boolean {
  return id === LOBBY;
}

/** 256 bits for one purpose (a storage name, a key) that do not reveal the id. */
export async function deriveBits(id: string, purpose: string): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(id), "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: SALT, info: encoder.encode(purpose) },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** A stable name for one purpose (an IndexedDB name, a relay room) that does not reveal the id. */
export async function deriveName(id: string, purpose: string): Promise<string> {
  return base58Encode(await deriveBits(id, purpose));
}

export type Room = { readonly id: string; readonly doc: PaintDoc };
type Hook = (room: Room) => void;

const openHooks = new Set<Hook>();
const closeHooks = new Set<Hook>();
let current: Room | undefined;

/** Runs `fn` for the open room, if any, and every room opened after it. */
export function onRoomOpen(fn: Hook): () => void {
  openHooks.add(fn);
  if (current) fn(current);
  return () => openHooks.delete(fn);
}

/** Runs `fn` as a room closes, before its document is destroyed. */
export function onRoomClose(fn: Hook): () => void {
  closeHooks.add(fn);
  return () => closeHooks.delete(fn);
}

export function currentRoom(): Room {
  if (!current) throw new Error("no room open");
  return current;
}

function openRoom(id: string): void {
  if (current?.id === id) return;
  if (current) {
    const closing = current;
    for (const fn of closeHooks) fn(closing);
    closing.doc.destroy();
    closing.doc.ydoc.destroy();
  }
  current = { id, doc: new PaintDoc(undefined, id === LOBBY ? lobbyLimits() : undefined) };
  for (const fn of openHooks) fn(current);
}

/** Dev only: `?cap=N` lowers the lobby's shape cap. */
function lobbyLimits(): Limits {
  const cap =
    import.meta.env.DEV && typeof location !== "undefined"
      ? Number(new URLSearchParams(location.search).get("cap"))
      : 0;
  return { maxShapes: cap > 0 ? cap : LOBBY_MAX_SHAPES };
}

function syncHash(): void {
  const { id, replace } = roomFromHash(location.hash);
  if (replace !== undefined) history.replaceState(history.state, "", replace);
  openRoom(id);
}

/** Opens the hash's room and follows hash changes (editing, back/forward) without reloading. */
export function startRooms(): void {
  syncHash();
  addEventListener("hashchange", syncHash);
}

/** Moves to room `id` as a new history entry, keeping the hash's other keys. */
export function goToRoom(id: string): void {
  const params = parseHash(location.hash);
  params.set("room", id);
  location.hash = formatHash(params);
  openRoom(id);
}

/** Moves to a fresh room. */
export function newRoom(): void {
  goToRoom(newRoomId());
}
