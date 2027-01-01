// @vitest-environment node
// .lanefather.toml (the pre-push hook) and verify.mjs (CI and the release gate)
// each list the verification steps. A step in one list only is a check one gate skips.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, expect, it } from "vitest";

import { buildSteps } from "./verify.mjs";

const root = new URL("../", import.meta.url);
const rootPath = fileURLToPath(root);

/** Bun reads TOML; Node does not. It also reads the bunfig.toml of its working directory. */
function readToml(file) {
  const code = 'console.log(JSON.stringify(Bun.TOML.parse(await Bun.file(process.argv[1]).text())))';
  return JSON.parse(execFileSync("bun", ["-e", code, file], { cwd: root, encoding: "utf8" }));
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

const { scripts } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

/** What `bun run typecheck` compiles: the files of every config its command names, as repository paths. */
function typecheckedFiles() {
  const configs = [...scripts.typecheck.matchAll(/\btsc\b[^&]*? -p (\S+)/g)].map(([, config]) => config);
  return configs.flatMap((config) => {
    const shown = execFileSync("node_modules/.bin/tsc", ["--showConfig", "-p", config], { cwd: root, encoding: "utf8" });
    return JSON.parse(shown).files.map((file) => file.replace(/^\.\//, ""));
  });
}

/** Git's `*` crosses directories, so these match at any depth. */
const TYPESCRIPT_IN_SCRIPTS = ["scripts/*.ts", "scripts/*.tsx", "scripts/*.mts", "scripts/*.cts"];

/**
 * The files matching Git pathspecs in the working tree, where tsc and Vitest expand their globs too: new files count
 * before `git add`, deleted ones do not.
 */
const filesInTree = (...pathspecs) =>
  execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...pathspecs], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter((file) => file && existsSync(new URL(file, root)));

/**
 * The test files a package script runs, as repository paths: Vitest lists the tests its arguments and `-t` select. It
 * has to load the files for that: a static parse misses the tests `oracleProperty` registers. Loading this file again
 * does not recurse, because listing runs no hooks.
 */
function testFilesRunBy(script) {
  if (!/^vitest [^&|;]*\brun\b[^&;]*$/.test(script)) throw new Error(`not a single Vitest run: ${script}`);
  const listed = execFileSync("sh", ["-c", script.replace(/\brun\b/, "list --json --no-static-parse")], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PATH: [path.join(rootPath, "node_modules/.bin"), process.env.PATH].join(path.delimiter) },
  });
  return [...new Set(JSON.parse(listed).map(({ file }) => path.relative(rootPath, file)))];
}

/** Names that say "test", those Vitest does not take included: such a file must fail the check, not be skipped. */
const isTestFile = (file) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || /^scripts\/(.*\/)?test-[^/]*\.[cm]?[jt]sx?$/.test(file);

let lanefather;
let checked;
let typescriptFiles;
let testFiles;
let run;

beforeAll(() => {
  lanefather = readToml(fileURLToPath(new URL("../.lanefather.toml", import.meta.url)));
  checked = new Set(typecheckedFiles());
  typescriptFiles = filesInTree(...TYPESCRIPT_IN_SCRIPTS);
  testFiles = filesInTree("src", "scripts").filter(isTestFile);
  run = new Set([scripts.test, scripts["test:oracles"]].flatMap(testFilesRunBy));
}, 60_000);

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
  expect(typescriptFiles.filter((file) => !checked.has(file))).toEqual([]);
});

it("runs every test file under src/ and scripts/ in the test or oracle step", () => {
  expect(testFiles.filter((file) => !run.has(file))).toEqual([]);
});
