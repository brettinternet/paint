import { PALETTE } from "../palette";
import { EMPTY } from "./raster";

/**
 * Lookup from palette index to a pixel for a little-endian `Uint32Array` view of RGBA bytes.
 * `EMPTY` and unknown indices map to `empty`.
 */
export function rgbaTable(empty: number): Uint32Array {
  const table = new Uint32Array(256).fill(empty);
  PALETTE.forEach(({ hex }, i) => {
    const n = Number.parseInt(hex.slice(1), 16);
    table[i] = (0xff << 24) | ((n & 0xff) << 16) | (n & 0xff00) | (n >>> 16);
  });
  table[EMPTY] = empty;
  return table;
}
