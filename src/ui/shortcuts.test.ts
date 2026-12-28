import { expect, test } from "bun:test";
import { createSpringSelect, SPRING_MS } from "./shortcuts";

function setup() {
  let tool = "pencil";
  let menuOpen = false;
  let clock = 0;
  const spring = createSpringSelect({
    getTool: () => tool,
    setTool: (next) => {
      tool = next;
      spring.onToolChange();
    },
    isMenuOpen: () => menuOpen,
    now: () => clock,
  });
  const pressV = (code = "KeyV") => {
    const prev = tool;
    tool = "select";
    spring.onToolChange();
    spring.arm(prev, code);
  };
  return {
    spring,
    pressV,
    tool: () => tool,
    setTool: (next: string) => {
      tool = next;
      spring.onToolChange();
    },
    setMenuOpen: (open: boolean) => {
      menuOpen = open;
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

test("tapping V switches to Select; holding past SPRING_MS or acting springs back", () => {
  const s = setup();

  // Quick tap stays in Select.
  s.pressV();
  s.advance(SPRING_MS - 10);
  s.spring.release("KeyV", "v");
  expect(s.tool()).toBe("select");

  // Holding past SPRING_MS without a gesture returns to the previous tool.
  s.setTool("rect");
  s.pressV();
  s.advance(SPRING_MS);
  s.spring.release("KeyV", "v");
  expect(s.tool()).toBe("rect");

  // A quick drag under SPRING_MS still returns once V is released.
  s.pressV();
  s.advance(20);
  s.spring.onGesture(true);
  s.advance(30);
  s.spring.onGesture(false);
  s.spring.release("KeyV", "v");
  expect(s.tool()).toBe("rect");
});

test("releasing V mid-drag defers returning until the gesture ends, even if modifiers changed event.key", () => {
  const s = setup();
  s.pressV("KeyV");
  s.spring.onGesture(true);
  // Alt+V on macOS reports "√" as event.key while event.code stays "KeyV".
  s.spring.release("KeyV", "√");
  expect(s.tool()).toBe("select");
  s.spring.onGesture(false);
  expect(s.tool()).toBe("pencil");
});

test("switching tools mid-hold or leaving a context menu open does not clobber the active tool", () => {
  const s = setup();

  // Double-clicking text while holding V switches to Text; releasing V keeps Text.
  s.pressV();
  s.spring.onGesture(true);
  s.setTool("text");
  s.spring.onGesture(false);
  s.spring.release("KeyV", "v");
  expect(s.tool()).toBe("text");

  // Releasing V while a context menu is open stays in Select so the menu survives.
  s.setTool("brush");
  s.pressV();
  s.spring.onGesture(true);
  s.setMenuOpen(true);
  s.spring.onGesture(false);
  s.spring.release("KeyV", "v");
  expect(s.tool()).toBe("select");

  // Window blur during a held drag still returns once Input resets the gesture.
  s.setMenuOpen(false);
  s.setTool("line");
  s.pressV();
  s.spring.onGesture(true);
  s.spring.blur();
  expect(s.tool()).toBe("select");
  s.spring.onGesture(false);
  expect(s.tool()).toBe("line");
});
