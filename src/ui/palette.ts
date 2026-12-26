import { PALETTE } from "../palette";
import { getState, setState, subscribe, swapColors } from "./store";

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP = 8;

/** Click or tap sets primary; right-click or long-press sets secondary; the swatch swaps them. */
export function createPalette(): HTMLElement {
  const palette = document.createElement("div");
  palette.className = "palette";

  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "swatch";
  const secondary = document.createElement("span");
  secondary.className = "swatch-secondary";
  const primary = document.createElement("span");
  primary.className = "swatch-primary";
  swatch.append(secondary, primary);
  swatch.addEventListener("click", swapColors);

  const colors = document.createElement("div");
  colors.className = "colors";
  colors.role = "group";
  colors.ariaLabel = "Colors";

  PALETTE.forEach(({ hex, name }, index) => {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "color";
    cell.style.setProperty("--color", hex);
    cell.ariaLabel = name;
    cell.title = name;

    let timer = 0;
    let start = { x: 0, y: 0 };
    let longPressed = false;
    const cancel = () => clearTimeout(timer);
    cell.addEventListener("pointerdown", (event) => {
      longPressed = false;
      if (event.pointerType === "mouse") return;
      start = { x: event.clientX, y: event.clientY };
      timer = window.setTimeout(() => {
        longPressed = true;
        setState({ secondary: index });
      }, LONG_PRESS_MS);
    });
    cell.addEventListener("pointermove", (event) => {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_SLOP) cancel();
    });
    cell.addEventListener("pointerup", cancel);
    cell.addEventListener("pointercancel", cancel);
    cell.addEventListener("click", (event) => {
      // A keyboard click (detail 0) never follows a long-press.
      if (longPressed && event.detail !== 0) longPressed = false;
      else setState({ primary: index });
    });
    // Right-click, the context-menu key, and Android's long-press.
    cell.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      setState({ secondary: index });
    });
    colors.append(cell);
  });

  const render = () => {
    const state = getState();
    const fg = PALETTE[state.primary] ?? PALETTE[0];
    const bg = PALETTE[state.secondary] ?? PALETTE[8];
    primary.style.background = fg.hex;
    secondary.style.background = bg.hex;
    swatch.ariaLabel = `Swap colors: primary ${fg.name}, secondary ${bg.name}`;
    swatch.title = `Primary ${fg.name}, secondary ${bg.name}`;
  };
  subscribe(render);
  render();

  palette.append(swatch, colors);
  return palette;
}
