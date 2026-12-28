import { commandForKey, isEnabled } from "../commands/registry";
import { isEditable } from "../input/dom";
import { getState, setState, subscribe } from "./store";

/** Hold duration (ms) after which releasing V returns to the previous tool even without a gesture. */
export const SPRING_MS = 250;

type SpringState = {
  back: string;
  code: string;
  downAt: number;
  used: boolean;
  pending: boolean;
};

export type SpringSelectHost = {
  getTool(): string;
  setTool(tool: string): void;
  isMenuOpen?(): boolean;
  now?(): number;
};

/**
 * Spring-loaded Select (`V`): tapping `V` switches to Select permanently; holding `V` while
 * acting on the canvas (or holding at least `SPRING_MS`) returns to the previous tool when `V` is
 * released. Releasing `V` mid-drag defers the return until the gesture ends.
 */
export function createSpringSelect(host: SpringSelectHost): {
  arm(previousTool: string, code: string): void;
  release(code: string, key: string): void;
  onGesture(active: boolean): void;
  onToolChange(): void;
  blur(): void;
} {
  const now = host.now ?? (() => performance.now());
  const isMenuOpen = host.isMenuOpen ?? (() => false);
  let state: SpringState | undefined;
  let gesturing = false;

  const finish = () => {
    const back = state?.back;
    state = undefined;
    if (back && host.getTool() === "select" && !isMenuOpen()) host.setTool(back);
  };

  const endHold = () => {
    if (!state) return;
    if (gesturing) {
      state.pending = true;
      return;
    }
    if (state.used || now() - state.downAt >= SPRING_MS) finish();
    else state = undefined;
  };

  return {
    arm(previousTool, code) {
      if (!previousTool || previousTool === "select") return;
      state = { back: previousTool, code, downAt: now(), used: false, pending: false };
    },
    release(code, key) {
      if (!state) return;
      const match = state.code ? code === state.code : key.toLowerCase() === "v";
      if (!match) return;
      endHold();
    },
    onGesture(active) {
      gesturing = active;
      if (!state) return;
      if (active) {
        if (host.getTool() === "select") state.used = true;
      } else if (state.pending) {
        finish();
      }
    },
    onToolChange() {
      if (state && host.getTool() !== "select") state = undefined;
    },
    blur: endHold,
  };
}

/** Dispatches key presses to the command registry, except while a text field has focus. */
export function bindShortcuts(options?: { isMenuOpen?: () => boolean }): {
  onGesture(active: boolean): void;
} {
  const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform ?? "");
  const spring = createSpringSelect({
    getTool: () => getState().tool,
    setTool: (tool) => setState({ tool }),
    ...(options?.isMenuOpen ? { isMenuOpen: options.isMenuOpen } : {}),
  });
  subscribe(spring.onToolChange);
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || isEditable(event.target)) return;
    const command = commandForKey(event);
    if (!command) return;
    // Let the OS native paste chord fire a real `paste` event so clipboard pictures need no prompt.
    if (command.id === "edit.paste") {
      const nativePaste = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (nativePaste) return;
    }
    // Claim the key even when disabled, so Ctrl+0 never falls through to browser zoom.
    event.preventDefault();
    if (event.repeat && command.id === "tool.select") return;
    if (!isEnabled(command)) return;
    const previousTool = command.id === "tool.select" ? getState().tool : "";
    command.run();
    if (previousTool) spring.arm(previousTool, event.code);
  });
  window.addEventListener("keyup", (event) => {
    spring.release(event.code, event.key);
  });
  window.addEventListener("blur", () => {
    spring.blur();
  });
  return { onGesture: spring.onGesture };
}
