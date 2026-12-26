import { expect, test } from "bun:test";
import jsQR from "jsqr";
import { newRoomId } from "../room";
import { qrModules } from "./qr";

/** Rasterizes modules at `scale` px each into RGBA, as a camera would see the dialog. */
function rasterize(modules: boolean[][], scale: number): Uint8ClampedArray {
  const size = modules.length * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[Math.floor(y / scale)]?.[Math.floor(x / scale)]) continue;
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
    }
  }
  return pixels;
}

test("the QR code decodes to the exact room link, at 88 characters and beyond", () => {
  const room = `https://brett.cloud/paint/#room=${newRoomId()}`;
  const links = [room, `${room}&x=${"y".repeat(88 - room.length - 3)}`, `${room}&name=caf%C3%A9`];
  expect(links[1]).toHaveLength(88);
  for (const link of links) {
    const modules = qrModules(link);
    const scale = 4;
    const size = modules.length * scale;
    expect(jsQR(rasterize(modules, scale), size, size)?.data).toBe(link);
  }
});
