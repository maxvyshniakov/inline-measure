// @vitest-environment node
// .lanefather.toml (the pre-push hook) and verify.mjs (CI and the release gate)
// each list the verification steps. A step in one list only is a check one gate skips.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { beforeAll, expect, it } from "vitest";

import { buildSteps } from "./verify.mjs";

/** Bun reads TOML; Node does not. */
function readToml(file) {
  const code = 'console.log(JSON.stringify(Bun.TOML.parse(await Bun.file(process.argv[1]).text())))';
  return JSON.parse(execFileSync("bun", ["-e", code, file], { encoding: "utf8" }));
}

/** One line a step, `name: command`, in name order: Lanefather orders its steps by `needs`. */
const hookSteps = (toml) => toml.checks.steps.map(({ name, command }) => `${name}: ${command.join(" ")}`).sort();
const gateSteps = (options) =>
  buildSteps(options).map(({ name, command: [file, args] }) => `${name}: ${[file, ...args].join(" ")}`).sort();

// The only difference allowed: what `verify --release` adds to a step both lists have (docs/agents/checks.md).
const RELEASE_ARGUMENTS = {
  changelog: " -- --release",
  "test-hygiene": " -- --warn-lowered",
};

let lanefather;

beforeAll(() => {
  lanefather = readToml(fileURLToPath(new URL("../.lanefather.toml", import.meta.url)));
});

it("runs the same steps in the pre-push hook and in verify", () => {
  expect(gateSteps()).toEqual(hookSteps(lanefather));
});

it("adds only the documented arguments to those steps under --release", () => {
  expect(gateSteps({ release: true })).toEqual(
    hookSteps(lanefather).map((step) => step + (RELEASE_ARGUMENTS[step.split(":")[0]] ?? "")),
  );
});
