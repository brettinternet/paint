import { type Command, registerCommand, unregisterCommand } from "../commands/registry";
import { isEditable } from "../input/dom";
import { isLobby, onRoomOpen } from "../room";
import { CHAT_MS, MAX_CHAT, type Presence } from "../sync/presence";

/** Gap between the field and the bottom of the canvas or the keyboard (CSS px). */
const MARGIN = 4;

/**
 * Cursor chat: `/` or Room → Say something opens a one-line field docked at the bottom of the
 * canvas, above a phone's keyboard. Its text shows beside this tab's cursor on every peer until
 * CHAT_MS after the last keystroke or Esc. Enter or leaving the field hides it and shows the
 * bubble beside this tab's own cursor too until it expires or Esc. Off in the public lobby.
 */
export function bindChat(canvas: HTMLElement, presence: Presence): void {
  const field = document.createElement("input");
  field.id = "paint-chat";
  field.name = "chat";
  field.type = "text";
  field.className = "field chat";
  field.maxLength = MAX_CHAT;
  field.autocomplete = "off";
  field.enterKeyHint = "done";
  field.ariaLabel = "Say something";
  field.hidden = true;
  canvas.parentElement?.append(field);

  const button = document.querySelector<HTMLButtonElement>('.history [data-command="room.chat"]');
  let allowed = false;
  const syncButton = () => {
    if (button) button.hidden = !allowed || presence.people().length === 0;
  };
  presence.onChange(syncButton);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduleClose = () => {
    clearTimeout(timer);
    timer = setTimeout(close, CHAT_MS);
  };
  const hide = () => {
    if (field.hidden) return;
    field.hidden = true;
    field.value = "";
    field.blur();
    presence.setChatShown(true);
    // Undo any scroll the browser made to reveal the field above a keyboard.
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  };
  const close = () => {
    clearTimeout(timer);
    presence.setChat(null);
    hide();
  };

  /** Sits on the lower of the canvas's and the visual viewport's bottom edges. */
  const place = () => {
    if (field.hidden) return;
    const view = canvas.getBoundingClientRect();
    const vv = window.visualViewport;
    const bottom = vv ? Math.min(view.bottom, vv.offsetTop + vv.height) : view.bottom;
    field.style.top = `${bottom - view.top - field.offsetHeight - MARGIN}px`;
  };
  window.visualViewport?.addEventListener("resize", place);
  window.visualViewport?.addEventListener("scroll", place);
  window.addEventListener("resize", place);

  const open = () => {
    close();
    field.hidden = false;
    place();
    field.focus({ preventScroll: true });
  };

  field.addEventListener("input", () => {
    presence.setChat(field.value);
    scheduleClose();
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
    else if (event.key === "Enter" && !event.isComposing) {
      if (field.value.trim()) {
        presence.setChat(field.value, true);
        scheduleClose();
      }
      hide();
    } else return;
    event.preventDefault();
  });
  field.addEventListener("blur", hide);
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || isEditable(event.target)) return;
    if (!presence.selfChat()) return;
    close();
    event.preventDefault();
  });

  const command: Command = {
    id: "room.chat",
    label: "Say something…",
    hint: "Shows a message beside your cursor.",
    menu: "Room",
    shortcut: "/",
    run: open,
  };
  onRoomOpen((room) => {
    allowed = !isLobby(room.id);
    presence.setChatAllowed(allowed);
    close();
    unregisterCommand(command.id);
    if (allowed) registerCommand(command, "room.join-public");
    syncButton();
  });
}
