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

/** Steps as `{ name, command }` in name order: Lanefather orders its steps by `needs`. */
const byName = (steps) => steps.toSorted((a, b) => a.name.localeCompare(b.name));
const hookSteps = (toml) => byName(toml.checks.steps.map(({ name, command }) => ({ name, command })));
const gateSteps = (options) =>
  byName(buildSteps(options).map(({ name, command: [file, args] }) => ({ name, command: [file, ...args] })));

// The only difference allowed: what `verify --release` adds to a step both lists have (docs/agents/checks.md).
const RELEASE_ARGUMENTS = {
  changelog: ["--", "--release"],
  "test-hygiene": ["--", "--warn-lowered"],
};

/** Each `needs` entry of a hook step that verify, which runs its steps in list order, does not run before that step. */
function unmetNeeds(toml) {
  const order = buildSteps().map(({ name }) => name);
  return toml.checks.steps.flatMap(({ name, needs = [] }) =>
    needs.filter((need) => !order.slice(0, Math.max(order.indexOf(name), 0)).includes(need)).map((need) => ({ name, need })),
  );
}

let lanefather;

beforeAll(() => {
  lanefather = readToml(fileURLToPath(new URL("../.lanefather.toml", import.meta.url)));
});

it("runs the same steps in the pre-push hook and in verify", () => {
  expect(gateSteps()).toEqual(hookSteps(lanefather));
});

it("runs each step of verify after the steps it needs", () => {
  expect(unmetNeeds(lanefather)).toEqual([]);
});

it("adds only the documented arguments to those steps under --release", () => {
  const names = lanefather.checks.steps.map(({ name }) => name);
  expect(names).toEqual(expect.arrayContaining(Object.keys(RELEASE_ARGUMENTS)));
  expect(gateSteps({ release: true })).toEqual(
    hookSteps(lanefather).map(({ name, command }) => ({ name, command: [...command, ...(RELEASE_ARGUMENTS[name] ?? [])] })),
  );
});
