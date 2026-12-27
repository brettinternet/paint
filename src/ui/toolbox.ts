import { getCommand, isEnabled, onCommandsChanged } from "../commands/registry";
import { getTools, type Tool, type ToolOption, toolCommand } from "../tools/registry";
import { commandButton } from "./button";
import { iconImage, swatchIcon } from "./icon";
import { getState, setState, setToolOption, subscribe } from "./store";

/** Must match the phone block in shell.css. */
export const PHONE_LAYOUT = "(orientation: portrait) and (max-width: 639.98px)";

/**
 * The toolbox renders from the tool registry. The options element is the well under the toolbox
 * on the wide layout and a popup above the tool strip on the phone layout, opened by tapping the
 * active tool.
 */
export function createToolbox(): { toolbox: HTMLElement; options: HTMLElement } {
  const phone = matchMedia(PHONE_LAYOUT);

  const toolbox = document.createElement("div");
  toolbox.className = "toolbox";
  toolbox.role = "toolbar";
  toolbox.ariaLabel = "Tools";

  const options = document.createElement("div");
  options.className = "options";
  options.id = "tool-options";
  options.role = "group";

  let open = false;
  let renderedTool: string | undefined;
  let shownTool: string | undefined;
  let optionGroups: { option: ToolOption; group: HTMLElement }[] = [];

  const actions = new Map(
    getTools().map((tool) => [
      tool,
      (tool.actions ?? []).map(({ command, icon }) => commandButton(command, icon)),
    ]),
  );
  const actionGroup = document.createElement("div");
  actionGroup.className = "actions";
  const enabled = (id: string) => {
    const command = getCommand(id);
    return command !== undefined && isEnabled(command);
  };
  /** Options, or an action that can run now. */
  const hasContent = (tool: Tool) =>
    tool.options.length > 0 || (tool.actions ?? []).some(({ command }) => enabled(command));
  const buttons = getTools().map((tool) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tool";
    button.ariaLabel = tool.label;
    button.dataset.command = toolCommand(tool.id);
    button.append(iconImage(tool.icon));
    button.addEventListener("click", () => {
      if (getState().tool !== tool.id) {
        open = false;
        setState({ tool: tool.id });
      } else if (phone.matches && hasContent(tool)) {
        open = !open;
        render();
      }
    });
    const { lock } = tool;
    if (lock) {
      button.addEventListener("dblclick", () => {
        const [off, on] = lock.choices;
        if (!off || !on) return;
        const value = getState().options[tool.id]?.[lock.key];
        setToolOption(tool.id, lock.key, value === on.value ? off.value : on.value);
      });
    }
    toolbox.append(button);
    return { tool, button };
  });

  const active = () => buttons.find(({ tool }) => tool.id === getState().tool);

  const close = () => {
    if (!open) return;
    open = false;
    render();
  };

  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node;
      if (open && !options.contains(target) && !active()?.button.contains(target)) close();
    },
    true,
  );
  document.addEventListener("keydown", (event) => {
    if (open && event.key === "Escape") {
      close();
      active()?.button.focus();
    }
  });
  phone.addEventListener("change", () => {
    open = false;
    render();
  });

  function renderOptions(): void {
    const current = active();
    if (!current) return;
    const values = getState().options[current.tool.id] ?? {};
    if (renderedTool !== current.tool.id) {
      renderedTool = current.tool.id;
      options.ariaLabel = `${current.tool.label} options`;
      optionGroups = current.tool.options.map((option) => {
        const group = document.createElement("div");
        group.className = "option";
        group.role = "group";
        group.ariaLabel = option.label;
        group.dataset.key = option.key;
        const choices = option.toggle ? option.choices.slice(1, 2) : option.choices;
        for (const choice of choices) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "choice";
          button.dataset.key = option.key;
          button.dataset.value = String(choice.value);
          button.ariaLabel = choice.label;
          button.title = choice.label;
          if (option.cells) button.classList.add("cell");
          if (choice.color !== undefined) button.classList.add("color");
          if (choice.emoji) {
            button.classList.add("emoji");
            button.textContent = choice.emoji;
          } else if (choice.color !== undefined) {
            button.append(iconImage(swatchIcon(choice.color)));
          } else if (choice.icon) {
            button.append(iconImage(choice.icon));
          } else {
            button.textContent = choice.label;
          }
          button.addEventListener("click", () => {
            const off = option.choices[0];
            const on = getState().options[current.tool.id]?.[option.key] === choice.value;
            const value = option.toggle && on && off ? off.value : choice.value;
            setToolOption(current.tool.id, option.key, value);
          });
          group.append(button);
        }
        return { option, group };
      });
      options.replaceChildren(...optionGroups.map(({ group }) => group));
      const buttons = actions.get(current.tool) ?? [];
      actionGroup.replaceChildren(...buttons);
      if (buttons.length) options.append(actionGroup);
    }
    for (const button of actions.get(current.tool) ?? []) {
      button.hidden = !enabled(button.dataset.command ?? "");
    }
    for (const { option, group } of optionGroups) {
      group.hidden = option.shown ? !option.shown(values) : false;
    }
    for (const button of options.querySelectorAll<HTMLButtonElement>(".choice")) {
      const key = button.dataset.key ?? "";
      button.ariaPressed = String(String(values[key]) === button.dataset.value);
    }
  }

  function render(): void {
    const current = active();
    if (open && !(current && hasContent(current.tool))) open = false;
    for (const { tool, button } of buttons) {
      const isActive = tool === current?.tool;
      button.ariaPressed = String(isActive);
      if (isActive && hasContent(tool)) {
        button.setAttribute("aria-controls", options.id);
        button.ariaExpanded = phone.matches ? String(open) : null;
      } else {
        button.removeAttribute("aria-controls");
        button.ariaExpanded = null;
      }
    }
    options.classList.toggle("open", open);
    renderOptions();
    if (current && current.tool.id !== shownTool) {
      shownTool = current.tool.id;
      if (phone.matches) current.button.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }

  subscribe(render);
  onCommandsChanged(render);
  render();
  return { toolbox, options };
}
