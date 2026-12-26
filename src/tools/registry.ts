import { getState, type OptionValue, setState } from "../ui/store";

export type ToolOption = {
  key: string;
  label: string;
  default: OptionValue;
  choices: readonly { value: OptionValue; label: string; icon?: string }[];
};

export type Tool = {
  id: string;
  label: string;
  /** 16×16 pixel-art SVG URL (see ui/icon.ts). */
  icon: string;
  shortcut: string;
  /** Rendered in the options well (wide) or the options popup (phone). */
  options: readonly ToolOption[];
};

const tools: Tool[] = [];

/** Adds a tool to the toolbox and seeds its option defaults. The first tool starts active. */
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
}

export function getTools(): readonly Tool[] {
  return tools;
}
