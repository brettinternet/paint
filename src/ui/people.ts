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
import { createDialog } from "./dialog";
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

  let nameDialog: HTMLDialogElement | undefined;
  let nameField: HTMLInputElement;
  const openNameDialog = () => {
    if (!nameDialog) {
      const { dialog, body } = createDialog("Set name");
      const form = document.createElement("form");
      form.className = "dialog-form";

      const label = document.createElement("label");
      label.className = "dialog-label";
      label.htmlFor = "paint-name";
      label.textContent = "Your name:";

      nameField = document.createElement("input");
      nameField.id = "paint-name";
      nameField.name = "name";
      nameField.type = "text";
      nameField.className = "field";
      nameField.maxLength = MAX_NAME;
      nameField.autocomplete = "off";

      const ok = document.createElement("button");
      ok.type = "submit";
      ok.className = "dialog-button";
      ok.textContent = "OK";

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "dialog-button";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => dialog.close());

      const actions = document.createElement("div");
      actions.className = "dialog-actions";
      actions.append(ok, cancel);

      form.append(label, nameField, actions);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const name = nameField.value.trim().slice(0, MAX_NAME);
        if (!name) return;
        const identity = { ...presence.identity, name };
        save(identity);
        presence.setIdentity(identity);
        dialog.close();
      });
      body.append(form);
      nameDialog = dialog;
    }
    nameField.value = presence.identity.name;
    if (!nameDialog.open) nameDialog.showModal();
    nameField.focus();
    nameField.select();
  };

  registerCommand({
    id: "room.set-name",
    label: "Set name…",
    hint: "Changes the name others see.",
    menu: "Room",
    separator: true,
    run: openNameDialog,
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
    people.forEach(({ peer, name, color }, i) => {
      registerCommand(
        {
          id: command(peer),
          label: name,
          hint: `Shows what ${name} sees.`,
          menu: "Room",
          separator: i === 0,
          swatch: PALETTE[color]?.hex ?? "",
          enabled: () => presence.people().some((p) => p.peer === peer && p.view),
          run: () => center(peer),
        },
        "room.join-public",
      );
    });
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
      people.flatMap(({ cursor, last, view: peerView, chat, color }) => {
        const at = cursor ?? last ?? peerView;
        return chat && at ? [{ x: at[0], y: at[1], text: chat, color: hex(color) }] : [];
      }),
    );
    list(people);
  });
  presence.onReaction(({ emoji, x, y }) => view.addReaction(emoji, x, y));
  return presence;
}
