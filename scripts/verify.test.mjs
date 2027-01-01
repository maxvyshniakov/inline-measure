// @vitest-environment node
// .lanefather.toml (the pre-push hook) and verify.mjs (CI and the release gate)
// each list the verification steps. A step in one list only is a check one gate skips.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, expect, it } from "vitest";

import { buildSteps } from "./verify.mjs";

const root = new URL("../", import.meta.url);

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

/** What `bun run typecheck` compiles: the files of every config its command names, as repository paths. */
function typecheckedFiles() {
  const { scripts } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
  const configs = [...scripts.typecheck.matchAll(/\btsc\b[^&]*? -p (\S+)/g)].map(([, config]) => config);
  return configs.flatMap((config) => {
    const shown = execFileSync("node_modules/.bin/tsc", ["--showConfig", "-p", config], { cwd: root, encoding: "utf8" });
    return JSON.parse(shown).files.map((file) => file.replace(/^\.\//, ""));
  });
}

/** Git's `*` crosses directories, so these match at any depth. */
const TYPESCRIPT_IN_SCRIPTS = ["scripts/*.ts", "scripts/*.tsx", "scripts/*.mts", "scripts/*.cts"];

/**
 * The TypeScript under scripts/ in the working tree, where tsc expands its globs too: new files count before
 * `git add`, deleted ones do not.
 */
const scriptsInTree = () =>
  execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...TYPESCRIPT_IN_SCRIPTS],
    { cwd: root, encoding: "utf8" },
  )
    .split("\0")
    .filter((file) => file && existsSync(new URL(file, root)));

let lanefather;
let checked;
let scripts;

beforeAll(() => {
  lanefather = readToml(fileURLToPath(new URL("../.lanefather.toml", import.meta.url)));
  checked = new Set(typecheckedFiles());
  scripts = scriptsInTree();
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

it("typechecks every TypeScript file under scripts/", () => {
  expect(scripts.filter((file) => !checked.has(file))).toEqual([]);
});
