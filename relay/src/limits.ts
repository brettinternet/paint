// Kept out of the entry module: workerd rejects non-handler exports there.
export const MAX_BLOB = 512 * 1024;
export const MAX_ROOM = 8 * 1024 * 1024;
export const MAX_SOCKETS = 32;
export const RATE_PER_SECOND = 20;
export const EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
