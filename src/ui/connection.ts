import { registerCommand, runCommand } from "../commands/registry";
import { nextStrategyHash } from "../room";
import type { ConnectionState } from "../sync/connection";
import type { PeopleMenu } from "./people";
import { showMessage } from "./status";

const NEXT_NETWORK = "room.next-network";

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
 * (phone layout). Tapping the indicator shows the full sentence. When every signaling relay
 * failed, both offer "Try another network". Returns the setter.
 */
export function bindConnection(peopleMenu?: PeopleMenu): (state: ConnectionState) => void {
  let offer = false;
  // The strategy is part of the link, so switching is always the user's call (SPEC "Networking").
  registerCommand({
    id: NEXT_NETWORK,
    label: "Try another network",
    hint: "Reopens this room on another signaling network. Others need the new link.",
    enabled: () => offer,
    run: () => {
      location.hash = nextStrategyHash(location.hash);
      showMessage("Share the link again: others need the new one to join");
    },
  });

  const status = document.createElement("span");
  status.role = "status";
  const people = document.createElement("button");
  people.type = "button";
  people.className = "people-status";
  people.hidden = true;
  peopleMenu?.bind(people, "above");
  const next = document.createElement("button");
  next.type = "button";
  next.className = "next-network";
  next.textContent = "Try another network";
  next.dataset.command = NEXT_NETWORK;
  next.addEventListener("click", () => runCommand(NEXT_NETWORK));
  document.querySelector('[data-slot="people"]')?.append(status, people, next);

  const compact = document.createElement("button");
  compact.type = "button";
  compact.className = "connection";
  compact.addEventListener("click", () => {
    if (!runCommand(NEXT_NETWORK)) showMessage(status.textContent ?? "");
  });
  document.querySelector('[data-slot="connection"]')?.append(compact);

  let shown = "";
  const show = (state: ConnectionState) => {
    const [text, short] = describe(state);
    if (text === shown) return;
    shown = text;
    offer = state.kind === "failed" && state.reason === "relay";
    const connected = state.kind === "connected";
    status.textContent = text;
    status.hidden = connected;
    people.textContent = text;
    people.hidden = !connected;
    if (!connected) peopleMenu?.close(people);
    next.hidden = !offer;
    compact.textContent = offer ? "Try another network" : short;
    compact.ariaLabel = offer ? `${text}. Try another network` : text;
    compact.hidden = short === "";
  };
  show(navigator.onLine ? { kind: "connecting" } : { kind: "offline" });
  return show;
}
