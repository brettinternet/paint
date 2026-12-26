import type { ConnectionState } from "../sync/connection";
import { showMessage } from "./status";

/** What the status bar says, and the short word the phone title bar shows. */
function describe(state: ConnectionState): [text: string, short: string] {
  switch (state.kind) {
    case "offline":
      return ["Offline: changes are saved on this device", "Offline"];
    case "connecting":
      return ["Looking for others…", "Looking…"];
    case "alone":
      return ["Only you are here", "Just you"];
    case "connected":
      // The title bar's people count already says how many.
      return [`${state.count} people here`, ""];
    case "failed":
      return state.reason === "relay"
        ? ["Can't connect: changes are saved on this device", "Can't connect"]
        : ["Can't reach someone: their network blocks direct connections", "Can't reach"];
  }
}

/**
 * Fills the status bar's connection cell (wide layout) and the title bar's compact indicator
 * (phone layout). Tapping the indicator shows the full sentence. Returns the setter.
 */
export function bindConnection(): (state: ConnectionState) => void {
  const status = document.createElement("span");
  status.role = "status";
  document.querySelector('[data-slot="people"]')?.append(status);

  const compact = document.createElement("button");
  compact.type = "button";
  compact.className = "connection";
  compact.addEventListener("click", () => showMessage(status.textContent ?? ""));
  document.querySelector('[data-slot="connection"]')?.append(compact);

  let shown = "";
  const show = (state: ConnectionState) => {
    const [text, short] = describe(state);
    if (text === shown) return;
    shown = text;
    status.textContent = text;
    compact.textContent = short;
    compact.ariaLabel = text;
    compact.hidden = short === "";
  };
  show(navigator.onLine ? { kind: "connecting" } : { kind: "offline" });
  return show;
}
