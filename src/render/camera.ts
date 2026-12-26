/** `x, y` is the world point at the viewport's top-left corner; one world pixel spans `zoom` CSS px. */
export type Camera = { x: number; y: number; zoom: number };

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 16;
export const DEFAULT_ZOOM = 2;

export const clampZoom = (zoom: number) => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);

export function worldToScreen(cam: Camera, wx: number, wy: number): [number, number] {
  return [(wx - cam.x) * cam.zoom, (wy - cam.y) * cam.zoom];
}

export function screenToWorld(cam: Camera, sx: number, sy: number): [number, number] {
  return [cam.x + sx / cam.zoom, cam.y + sy / cam.zoom];
}

/** Changes zoom while keeping the world point under screen point (sx, sy) fixed. */
export function zoomAt(cam: Camera, sx: number, sy: number, zoom: number): Camera {
  const z = clampZoom(zoom);
  const [wx, wy] = screenToWorld(cam, sx, sy);
  return { x: wx - sx / z, y: wy - sy / z, zoom: z };
}

/**
 * The resting camera nearest `cam`, settled about screen point (sx, sy). At zoom ≥ 100% one world
 * pixel becomes a whole number of device pixels; at any zoom the origin lands on a device pixel.
 */
export function settle(cam: Camera, dpr: number, sx: number, sy: number): Camera {
  let zoom = clampZoom(cam.zoom);
  if (zoom >= 1) {
    const n = Math.round(zoom * dpr);
    zoom = Math.min(Math.max(n, Math.ceil(dpr)), Math.floor(MAX_ZOOM * dpr)) / dpr;
  }
  const next = zoomAt(cam, sx, sy, zoom);
  const k = zoom * dpr;
  return { x: Math.round(next.x * k) / k, y: Math.round(next.y * k) / k, zoom };
}

/** The next power-of-two zoom above (`direction` 1) or below (-1) `zoom`, clamped. */
export function zoomStep(zoom: number, direction: 1 | -1): number {
  const level = Math.log2(zoom);
  const next = direction > 0 ? Math.floor(level + 1e-6) + 1 : Math.ceil(level - 1e-6) - 1;
  return clampZoom(2 ** next);
}

/**
 * The camera that shows world bounds [x0, x1) × [y0, y1) whole and centered in a `width` ×
 * `height` CSS px view with `margin` px to spare, zoomed in no further than `maxZoom`. Zoom at or
 * above 100% rounds down to whole device pixels so settling cannot push content out of view.
 */
export function fitCamera(
  bounds: { x0: number; y0: number; x1: number; y1: number },
  width: number,
  height: number,
  dpr: number,
  maxZoom: number,
  margin = 16,
): Camera {
  const bw = Math.max(bounds.x1 - bounds.x0, 1);
  const bh = Math.max(bounds.y1 - bounds.y0, 1);
  let zoom = clampZoom(Math.min((width - 2 * margin) / bw, (height - 2 * margin) / bh, maxZoom));
  if (zoom >= 1) zoom = Math.max(Math.floor(zoom * dpr) / dpr, MIN_ZOOM);
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cy = (bounds.y0 + bounds.y1) / 2;
  return { x: cx - width / 2 / zoom, y: cy - height / 2 / zoom, zoom };
}
