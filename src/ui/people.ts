import { registerCommand, unregisterCommand } from "../commands/registry";
import type { Shape } from "../doc";
import { PALETTE } from "../palette";
import { type Camera, screenToWorld } from "../render/camera";
import type { Bubble, Laser, RemoteCursor } from "../render/renderer";
import {
  type Identity,
  identityOf,
  MAX_NAME,
  PERSON_COLORS,
  type Person,
  Presence,
} from "../sync/presence";
import { iconImage, pixelIcon } from "./icon";

const KEY = "paint.identity";

export type PresenceView = {
  getCamera(): Camera;
  setCamera(camera: Camera): void;
  /** CSS px. */
  getSize(): [width: number, height: number];
  onCamera(fn: (camera: Camera) => void): void;
  setDrafts(shapes: readonly Shape[], owner: string): void;
  setCursors(cursors: readonly RemoteCursor[]): void;
  setLasers(lasers: readonly Laser[]): void;
  setBubbles(bubbles: readonly Bubble[]): void;
  addReaction(emoji: string, x: number, y: number): void;
};

const personArt = [
  "................",
  "......wwww......",
  ".....wwwwww.....",
  ".....wwwwww.....",
  ".....wwwwww.....",
  "......wwww......",
  "................",
  "....wwwwwwww....",
  "...wwwwwwwwww...",
  "...wwwwwwwwww...",
  "...wwwwwwwwww...",
  "...wwwwwwwwww...",
  "...wwwwwwwwww...",
  "................",
  "................",
  "................",
];

function read(text: string | null): Identity | undefined {
  try {
    return identityOf(JSON.parse(text ?? "null"));
  } catch {
    return undefined;
  }
}

function save(identity: Identity): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(identity));
  } catch {
    // Private mode: the name lasts for this tab.
  }
}

/** The saved identity, or a new random one saved for next time. */
function loadIdentity(): Identity {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // Unavailable storage gets a fresh identity.
  }
  const identity = read(saved) ?? {
    name: `Guest ${100 + Math.floor(Math.random() * 900)}`,
    color: PERSON_COLORS[Math.floor(Math.random() * PERSON_COLORS.length)] as number,
  };
  save(identity);
  return identity;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * This tab's presence, fed from `canvas` and `view` and drawn back into them: other people's
 * cursors and drafts, the people count in the title bar, and the Room menu's name and people.
 */
export function bindPresence(canvas: HTMLElement, view: PresenceView): Presence {
  const presence = new Presence(loadIdentity());
  window.addEventListener("storage", (event) => {
    const identity = event.key === KEY ? read(event.newValue) : undefined;
    if (identity) presence.setIdentity(identity);
  });

  // A mouse is shown while over the canvas; touch and pen have no hover, so only in contact.
  const contacts = new Set<number>();
  const at = (event: PointerEvent): [number, number] => {
    const rect = canvas.getBoundingClientRect();
    const [x, y] = screenToWorld(
      view.getCamera(),
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    return [round(x), round(y)];
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse") contacts.add(event.pointerId);
    presence.setCursor(at(event));
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse" || contacts.has(event.pointerId)) {
      presence.setCursor(at(event));
    }
  });
  const lift = (event: PointerEvent) => {
    if (event.pointerType === "mouse") {
      if (event.type === "pointerleave") presence.setCursor(null);
      return;
    }
    contacts.delete(event.pointerId);
    if (!contacts.size) presence.setCursor(null);
  };
  for (const type of ["pointerup", "pointercancel", "pointerleave"] as const) {
    canvas.addEventListener(type, lift);
  }

  const sendView = (camera: Camera) => {
    const [w, h] = view.getSize();
    presence.setView([
      Math.round(camera.x + w / 2 / camera.zoom),
      Math.round(camera.y + h / 2 / camera.zoom),
    ]);
  };
  view.onCamera(sendView);
  sendView(view.getCamera());

  registerCommand({
    id: "room.set-name",
    label: "Set name…",
    hint: "Changes the name others see.",
    menu: "Room",
    run: () => {
      const name = prompt("Your name", presence.identity.name)?.trim().slice(0, MAX_NAME);
      if (!name) return;
      const identity = { ...presence.identity, name };
      save(identity);
      presence.setIdentity(identity);
    },
  });

  const count = document.createElement("div");
  count.className = "people";
  count.hidden = true;
  const countText = document.createElement("span");
  count.append(iconImage(pixelIcon(personArt)), countText);
  document.querySelector('[data-slot="count"]')?.append(count);

  const center = (peer: string) => {
    const target = presence.people().find((p) => p.peer === peer)?.view;
    if (!target) return;
    const camera = view.getCamera();
    const [w, h] = view.getSize();
    view.setCamera({
      x: target[0] - w / 2 / camera.zoom,
      y: target[1] - h / 2 / camera.zoom,
      zoom: camera.zoom,
    });
  };

  let listed: Person[] = [];
  const command = (peer: string) => `room.person.${peer}`;
  const list = (people: Person[]) => {
    const same =
      people.length === listed.length &&
      people.every((p, i) => {
        const q = listed[i] as Person;
        return p.peer === q.peer && p.name === q.name && p.color === q.color;
      });
    if (same) return;
    for (const p of listed) unregisterCommand(command(p.peer));
    listed = people;
    for (const { peer, name, color } of people) {
      registerCommand({
        id: command(peer),
        label: name,
        hint: `Shows what ${name} sees.`,
        menu: "Room",
        swatch: PALETTE[color]?.hex ?? "",
        enabled: () => presence.people().some((p) => p.peer === peer && p.view),
        run: () => center(peer),
      });
    }
    const n = people.length + 1;
    count.hidden = people.length === 0;
    countText.textContent = String(n);
    count.title = `${n} people here`;
  };

  const hex = (color: number) => PALETTE[color]?.hex ?? "#000080";
  presence.onChange(() => {
    const people = presence.people();
    view.setDrafts(presence.remoteDrafts(), "remote");
    view.setCursors(
      people.flatMap(({ cursor, name, color }) =>
        cursor ? [{ x: cursor[0], y: cursor[1], name, color: hex(color) }] : [],
      ),
    );
    view.setLasers(presence.lasers().map(({ color, strokes }) => ({ color: hex(color), strokes })));
    view.setBubbles(
      people.flatMap(({ cursor, last, chat, color }) => {
        const at = cursor ?? last;
        return chat && at ? [{ x: at[0], y: at[1], text: chat, color: hex(color) }] : [];
      }),
    );
    list(people);
  });
  presence.onReaction(({ emoji, x, y }) => view.addReaction(emoji, x, y));
  return presence;
}
