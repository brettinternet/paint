/** The 16 Windows 3.x/95 colors, in Paint's order: two rows of eight. Shapes store these indices. */
export const PALETTE = [
  { hex: "#000000", name: "Black" },
  { hex: "#808080", name: "Gray" },
  { hex: "#800000", name: "Maroon" },
  { hex: "#808000", name: "Olive" },
  { hex: "#008000", name: "Green" },
  { hex: "#008080", name: "Teal" },
  { hex: "#000080", name: "Navy" },
  { hex: "#800080", name: "Purple" },
  { hex: "#ffffff", name: "White" },
  { hex: "#c0c0c0", name: "Silver" },
  { hex: "#ff0000", name: "Red" },
  { hex: "#ffff00", name: "Yellow" },
  { hex: "#00ff00", name: "Lime" },
  { hex: "#00ffff", name: "Aqua" },
  { hex: "#0000ff", name: "Blue" },
  { hex: "#ff00ff", name: "Fuchsia" },
] as const;

/** Default canvas background color (White). */
export const DEFAULT_BACKGROUND = 8;
