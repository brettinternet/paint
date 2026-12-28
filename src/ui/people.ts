import { registerCommand, unregisterCommand } from "../commands/registry";
import { type Author, MAX_NAME, type Shape } from "../doc";
import { PALETTE } from "../palette";
import { type Camera, screenToWorld } from "../render/camera";
import type { Laser, RemoteCursor } from "../render/renderer";
import { onRoomClose } from "../room";
import { type Identity, identityOf, PERSON_COLORS, type Person, Presence } from "../sync/presence";
import { remoteCursorKind } from "./cursors";
import { createDialog } from "./dialog";
import { BOT_ART, iconImage, pixelIcon } from "./icon";
import { subscribe } from "./store";

const KEY = "paint.identity";

export type PeopleMenu = {
  /** Wires `button` to toggle the people list anchored `"below"` or `"above"` it. */
  bind(button: HTMLButtonElement, place: "below" | "above"): void;
  /** Closes the people list if it is currently anchored to `button`. */
  close(button: HTMLElement): void;
};

export type PresenceView = {
  getCamera(): Camera;
  setCamera(camera: Camera): void;
  /** CSS px. */
  getSize(): [width: number, height: number];
  onCamera(fn: (camera: Camera) => void): void;
  setDrafts(shapes: readonly Shape[], owner: string): void;
  setCursors(cursors: readonly RemoteCursor[]): void;
  setLasers(lasers: readonly Laser[]): void;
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

const botIcon = pixelIcon(BOT_ART);

/** The saved name and color; the agent flag is per session and never stored. */
function read(text: string | null): Identity | undefined {
  try {
    const identity = identityOf(JSON.parse(text ?? "null"));
    return identity && { name: identity.name, color: identity.color };
  } catch {
    return undefined;
  }
}

function save({ name, color }: Identity): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ name, color }));
  } catch {
    // Private mode: the name lasts for this tab.
  }
}

const guestName = () => `Guest ${100 + Math.floor(Math.random() * 900)}`;
const GUEST_NAME = /^Guest \d{3}$/;

/** Who this tab's shapes are by: none until the person names themselves (or is an agent). */
export function authorOf({ name, agent }: Identity): Author | undefined {
  if (agent) return { name, agent };
  return GUEST_NAME.test(name) ? undefined : { name };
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
    name: guestName(),
    color: PERSON_COLORS[Math.floor(Math.random() * PERSON_COLORS.length)] as number,
  };
  save(identity);
  return identity;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * This tab's presence, fed from `canvas` and `view` and drawn back into them: other people's
 * cursors and drafts, the clickable people count in the title bar, and the Room menu's name and
 * people. Returns the presence instance and a binder for additional people-list triggers.
 */
export function bindPresence(
  canvas: HTMLElement,
  view: PresenceView,
): { presence: Presence; peopleMenu: PeopleMenu } {
  // The person's chosen name and color, apart from any session override (set_identity).
  let saved = loadIdentity();
  const presence = new Presence(saved);
  window.addEventListener("storage", (event) => {
    const identity = event.key === KEY ? read(event.newValue) : undefined;
    if (!identity) return;
    saved = identity;
    presence.setIdentity(presence.identity.agent ? { ...identity, agent: true } : identity);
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
  onRoomClose(() => {
    contacts.clear();
    presence.clearCursor();
  });

  const sendView = (camera: Camera) => {
    const [w, h] = view.getSize();
    presence.setView([
      Math.round(camera.x + w / 2 / camera.zoom),
      Math.round(camera.y + h / 2 / camera.zoom),
    ]);
  };
  view.onCamera(sendView);
  sendView(view.getCamera());

  const syncCursorKind = () => presence.setCursorKind(remoteCursorKind());
  syncCursorKind();
  subscribe(syncCursorKind);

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
        saved = { ...saved, name };
        save(saved);
        presence.setIdentity({ ...presence.identity, name });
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

  const hex = (color: number) => PALETTE[color]?.hex ?? "#000080";

  const count = document.createElement("button");
  count.type = "button";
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

  const popup = document.createElement("div");
  popup.className = "menu people-menu";
  popup.role = "menu";
  popup.ariaLabel = "People here";
  popup.hidden = true;
  (document.querySelector(".window") ?? document.body).append(popup);

  let openAnchor: HTMLButtonElement | undefined;
  let openPlace: "below" | "above" = "below";
  let popupKey = "";

  const popupItems = () => [...popup.querySelectorAll<HTMLButtonElement>(".menu-item")];
  const wrap = (index: number, length: number) => (index + length) % length;

  const closePopup = () => {
    if (!openAnchor) return;
    openAnchor.ariaExpanded = "false";
    openAnchor = undefined;
    popupKey = "";
    popup.hidden = true;
    popup.style.left = "";
    popup.style.top = "";
    popup.replaceChildren();
  };

  const positionPopup = () => {
    if (!openAnchor) return;
    const rect = openAnchor.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const maxHeight =
      openPlace === "above" ? Math.max(0, rect.top) : Math.max(0, window.innerHeight - rect.bottom);
    popup.style.left = "";
    popup.style.top = "";
    popup.style.maxHeight = `${maxHeight}px`;
    const left = Math.max(0, Math.min(rect.right - popup.offsetWidth, width - popup.offsetWidth));
    const top = openPlace === "above" ? Math.max(0, rect.top - popup.offsetHeight) : rect.bottom;
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  };

  const menuItem = (
    labelText: string,
    swatch: string,
    commandId: string,
    enabled: boolean,
    run: () => void,
    tag?: string,
    agent?: boolean,
  ): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "menu-item";
    button.role = "menuitem";
    button.tabIndex = -1;
    button.dataset.command = commandId;
    button.ariaDisabled = String(!enabled);

    const label = document.createElement("span");
    const box = document.createElement("span");
    box.className = "menu-swatch";
    box.style.background = swatch;
    label.append(box);
    if (agent) label.append(iconImage(botIcon));
    label.append(labelText);

    const extra = document.createElement("span");
    extra.className = "menu-shortcut";
    extra.textContent = tag ?? "";

    button.append(label, extra);
    button.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") button.focus({ preventScroll: true });
    });
    button.addEventListener("click", () => {
      if (button.ariaDisabled === "true") return;
      closePopup();
      (document.activeElement as HTMLElement | null)?.blur();
      run();
    });
    return button;
  };

  const renderPopup = (force = false) => {
    if (!openAnchor) return;
    const people = presence.people();
    const self = presence.identity;
    const key = [
      `${self.color}:${self.name}:${self.agent ? 1 : 0}`,
      ...people.map((p) => `${p.peer}:${p.color}:${p.name}:${p.view ? 1 : 0}:${p.agent ? 1 : 0}`),
    ].join("\0");
    if (!force && key === popupKey) return;
    popupKey = key;

    const activeCommand =
      document.activeElement instanceof HTMLElement && popup.contains(document.activeElement)
        ? document.activeElement.dataset.command
        : undefined;

    const nodes: Node[] = [
      menuItem(
        self.name,
        hex(self.color),
        "room.set-name",
        true,
        openNameDialog,
        "you",
        self.agent,
      ),
    ];
    if (people.length > 0) {
      const sep = document.createElement("hr");
      sep.className = "menu-separator";
      sep.role = "separator";
      nodes.push(sep);
      for (const { peer, name, color, view: peerView, agent } of people) {
        nodes.push(
          menuItem(
            name,
            hex(color),
            command(peer),
            Boolean(peerView),
            () => center(peer),
            undefined,
            agent,
          ),
        );
      }
    }
    popup.replaceChildren(...nodes);
    positionPopup();
    if (activeCommand) {
      popupItems()
        .find((b) => b.dataset.command === activeCommand)
        ?.focus({ preventScroll: true });
    }
  };

  const openPopup = (
    anchor: HTMLButtonElement,
    place: "below" | "above",
    focus?: "first" | "last",
  ) => {
    closePopup();
    openAnchor = anchor;
    openPlace = place;
    anchor.ariaExpanded = "true";
    popup.hidden = false;
    renderPopup(true);
    const items = popupItems();
    (focus === "last" ? items.at(-1) : focus === "first" ? items[0] : undefined)?.focus();
  };

  const peopleMenu: PeopleMenu = {
    bind: (button, place) => {
      button.ariaHasPopup = "menu";
      button.ariaExpanded = "false";
      button.addEventListener("click", (event) => {
        if (openAnchor === button) closePopup();
        else openPopup(button, place, event.detail === 0 ? "first" : undefined);
      });
      button.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown") openPopup(button, place, "first");
        else if (event.key === "ArrowUp") openPopup(button, place, "last");
        else if (event.key === "Escape" && openAnchor === button) closePopup();
        else return;
        event.preventDefault();
        event.stopPropagation();
      });
    },
    close: (button) => {
      if (openAnchor === button) closePopup();
    },
  };
  peopleMenu.bind(count, "below");

  popup.addEventListener("keydown", (event) => {
    const items = popupItems();
    if (!items.length) return;
    const index = items.indexOf(event.target as HTMLButtonElement);
    switch (event.key) {
      case "ArrowDown":
        items[wrap(index + 1, items.length)]?.focus();
        break;
      case "ArrowUp":
        items[wrap(index < 0 ? items.length - 1 : index - 1, items.length)]?.focus();
        break;
      case "Home":
        items[0]?.focus();
        break;
      case "End":
        items.at(-1)?.focus();
        break;
      case "Enter":
      case " ":
        if (index >= 0) items[index]?.click();
        else return;
        break;
      case "Escape": {
        const trigger = openAnchor;
        closePopup();
        trigger?.focus();
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!openAnchor) return;
      const target = event.target as Node;
      if (!popup.contains(target) && !openAnchor.contains(target)) closePopup();
    },
    true,
  );
  document.addEventListener("keydown", (event) => {
    if (!openAnchor || event.key !== "Escape") return;
    const trigger = openAnchor;
    const restore =
      document.activeElement instanceof Node &&
      (popup.contains(document.activeElement) || trigger.contains(document.activeElement));
    closePopup();
    if (restore) trigger.focus();
    event.preventDefault();
    event.stopPropagation();
  });
  popup.addEventListener("focusout", (event) => {
    const next = event.relatedTarget as Node | null;
    if (next && !popup.contains(next) && !openAnchor?.contains(next)) closePopup();
  });
  window.addEventListener("resize", closePopup);
  window.addEventListener("hashchange", closePopup);

  const list = (people: Person[]) => {
    const same =
      people.length === listed.length &&
      people.every((p, i) => {
        const q = listed[i] as Person;
        return p.peer === q.peer && p.name === q.name && p.color === q.color && p.agent === q.agent;
      });
    if (same) return;
    for (const p of listed) unregisterCommand(command(p.peer));
    listed = people;
    people.forEach(({ peer, name, color, agent }, i) => {
      registerCommand(
        {
          id: command(peer),
          label: name,
          hint: `Shows what ${name} sees.`,
          menu: "Room",
          separator: i === 0,
          swatch: PALETTE[color]?.hex ?? "",
          ...(agent && { icon: botIcon }),
          enabled: () => presence.people().some((p) => p.peer === peer && p.view),
          run: () => center(peer),
        },
        "room.join-public",
      );
    });
    const n = people.length + 1;
    count.hidden = people.length === 0;
    if (people.length === 0) peopleMenu.close(count);
    countText.textContent = String(n);
    count.title = `${n} people here`;
    count.ariaLabel = `${n} people here`;
  };

  presence.onIdentity(() => renderPopup());
  presence.onChange(() => {
    const people = presence.people();
    view.setDrafts(presence.remoteDrafts(), "remote");
    const cursors: RemoteCursor[] = people.flatMap(
      ({ cursor, cursorKind, last, view: peerView, name, color, chat, agent }) => {
        const at = cursor ?? (chat ? (last ?? peerView) : undefined);
        return at
          ? [
              {
                x: at[0],
                y: at[1],
                name,
                color: hex(color),
                chat,
                arrow: cursor !== undefined,
                kind: cursorKind,
                agent,
              },
            ]
          : [];
      },
    );
    const self = presence.selfChat();
    if (self) {
      cursors.push({
        x: self.at[0],
        y: self.at[1],
        name: self.name,
        color: hex(self.color),
        chat: self.chat,
        arrow: false,
        offsetY: self.pointer ? 18 : undefined,
        agent: self.agent,
      });
    }
    view.setCursors(cursors);
    view.setLasers(presence.lasers().map(({ color, strokes }) => ({ color: hex(color), strokes })));
    list(people);
    renderPopup();
  });
  presence.onReaction(({ emoji, x, y }) => view.addReaction(emoji, x, y));
  return { presence, peopleMenu };
}
