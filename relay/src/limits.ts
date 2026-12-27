// Kept out of the entry module: workerd rejects non-handler exports there.
export const MAX_BLOB = 512 * 1024;
export const MAX_ROOM = 8 * 1024 * 1024;
export const MAX_SOCKETS = 32;
export const RATE_PER_SECOND = 20;
export const EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
/** Largest presence blob (decoded), and its frame: base64 of it plus the JSON envelope. */
export const MAX_PRESENCE = 1024;
export const MAX_PRESENCE_FRAME = Math.ceil(MAX_PRESENCE / 3) * 4 + 128;
/** Presence that outlives its socket: lifetime bounds (ms), and how many a room holds. */
export const MIN_PRESENCE_TTL = 1000;
export const MAX_PRESENCE_TTL = 60_000;
export const MAX_TTL_PRESENCE = 16;
export const PRESENCE_PER_SECOND = 1;
export const PRESENCE_BURST = 5;
