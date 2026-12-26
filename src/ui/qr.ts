import { encode } from "uqr";

/** QR modules for `text` at error-correction level M, with the standard four-module quiet zone. */
export function qrModules(text: string): boolean[][] {
  return encode(text, { ecc: "M", boostEcc: false, border: 4 }).data;
}

/** Draws `text` as a QR code on `canvas`, one canvas pixel per module; CSS scales it crisply. */
export function drawQr(canvas: HTMLCanvasElement, text: string): void {
  const modules = qrModules(text);
  canvas.width = canvas.height = modules.length;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, modules.length, modules.length);
  ctx.fillStyle = "#000";
  modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) ctx.fillRect(x, y, 1, 1);
    });
  });
}
