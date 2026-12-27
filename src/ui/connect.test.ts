import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { agentPrompt, inspectCommand, llmsUrl } from "./connect";

// A link someone sends can carry anything the fragment allows unescaped; pasting the copied
// command must pass it to the CLI verbatim and run nothing else.
const HOSTILE = "https://brett.cloud/paint/#room=abc&x=$(touch pwned)`id`!!'\"';echo";

test("the CLI command passes a crafted link through the shell verbatim", () => {
  const command = inspectCommand(HOSTILE).replace("npx -y painternet inspect", "printf %s");
  const { stdout, status } = spawnSync("sh", ["-c", command], { encoding: "utf8" });
  expect(status).toBe(0);
  expect(stdout).toBe(HOSTILE);
});

test("llmsUrl stays under the app base even without a trailing slash", () => {
  expect(llmsUrl("https://brett.cloud/paint#room=abc", "/paint/")).toBe(
    "https://brett.cloud/paint/llms.txt",
  );
  expect(llmsUrl("https://brett.cloud/paint/#room=abc", "/paint/")).toBe(
    "https://brett.cloud/paint/llms.txt",
  );
  const prompt = agentPrompt(
    "https://brett.cloud/paint/#room=abc",
    "https://brett.cloud/paint/llms.txt",
  );
  expect(prompt).toContain("https://brett.cloud/paint/#room=abc");
  expect(prompt).toContain("https://brett.cloud/paint/llms.txt");
  expect(prompt).toContain("npx -y painternet --skill");
});
