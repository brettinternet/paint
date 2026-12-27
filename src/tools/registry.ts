import { registerCommand } from "../commands/registry";
import { getState, type OptionValue, setState } from "../ui/store";

export type ToolOption = {
  key: string;
  label: string;
  default: OptionValue;
  /** One button that flips between `choices[0]` (off) and `choices[1]` (on). */
  toggle?: boolean;
  /** Choices are colored pictures, shown as a grid of square cells. */
  cells?: boolean;
  /** Shown only while this holds for the tool's option values. */
  shown?: (values: Readonly<Record<string, OptionValue>>) => boolean;
  /** `emoji` shows that emoji's pixel cell, and `color` a swatch of that palette index, in place of `icon`. */
  choices: readonly {
    value: OptionValue;
    label: string;
    icon?: string;
    emoji?: string;
    color?: number;
  }[];
};

/** One integer world pixel. */
export type Point = readonly [x: number, y: number];

/** A pointer event as tools see it, in integer world pixels. */
export type ToolEvent = {
  x: number;
  y: number;
  pointer: "mouse" | "pen" | "touch";
  /** Primary: left button, finger, pen tip. Secondary: right button, pen barrel button. */
  button: "primary" | "secondary" | "eraser";
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
};

/** `points` holds every coalesced point since the last event, no two consecutive alike; `x, y` is the last. */
export type ToolMoveEvent = ToolEvent & { points: readonly Point[] };

export type Tool = {
  id: string;
  label: string;
  /** 16×16 pixel-art SVG URL (see ui/icon.ts). */
  icon: string;
  shortcut: string;
  /** Rendered in the options well (wide) or the options popup (phone). */
  options: readonly ToolOption[];
  /** Command buttons shown with the options while their commands are enabled. */
  actions?: readonly { command: string; icon: string }[];
  /**
   * A gesture is `down`, any number of `move`, then `up` (keep the result) or `cancel` (discard
   * it). The input layer sends them to the tool that was active at `down`.
   */
  down?(event: ToolEvent): void;
  move?(event: ToolMoveEvent): void;
  up?(event: ToolEvent): void;
  cancel?(): void;
  /** A mouse or pen moved over the canvas with no button held and no gesture or pan running. */
  hover?(event: ToolEvent): void;
  /** The hovering pointer left, a gesture or pan started, or input was reset. */
  hoverLeave?(): void;
  /** The toggle a double-click on the tool's button flips, like a tool lock. */
  lock?: ToolOption;
};

const tools: Tool[] = [];

/**
 * Adds a tool to the toolbox, seeds its option defaults, and registers its `tool.<id>` command for
 * the shortcut, tooltip, and hint. The first tool starts active.
 */
export function registerTool(tool: Tool): void {
  if (tools.some((t) => t.id === tool.id)) throw new Error(`tool "${tool.id}" already registered`);
  tools.push(tool);
  const state = getState();
  setState({
    tool: state.tool || tool.id,
    options: {
      ...state.options,
      [tool.id]: Object.fromEntries(tool.options.map((o) => [o.key, o.default])),
    },
  });
  registerCommand({
    id: toolCommand(tool.id),
    label: tool.label,
    ...(tool.shortcut ? { shortcut: tool.shortcut } : {}),
    run: () => setState({ tool: tool.id }),
  });
}

export function toolCommand(id: string): string {
  return `tool.${id}`;
}

export function getTools(): readonly Tool[] {
  return tools;
}

/** The tool a gesture uses: the eraser for a pen's eraser end, else the one selected in the store. */
export function getActiveTool(button?: ToolEvent["button"]): Tool | undefined {
  const id = button === "eraser" ? "eraser" : getState().tool;
  return tools.find((t) => t.id === id);
}
