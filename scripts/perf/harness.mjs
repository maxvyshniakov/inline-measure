// Shared by the browser scripts. Import after ./tmpdir.mjs.
import { chromium, firefox, webkit } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const launchers = { chromium, firefox, webkit };
export const ENGINES = Object.keys(launchers);

export function option(name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
}

/** Installed Firefox over WebDriver BiDi, unless --bundled-firefox asks for Playwright's. */
export function launchEngine(name) {
  return launchers[name].launch({
    headless: true,
    ...(name === "firefox" && !args.includes("--bundled-firefox") ? { channel: "moz-firefox" } : {}),
  });
}

/** Copies the `src` of a commit into a temporary directory the caller removes. */
export async function snapshotSource(ref, prefix) {
  const scratch = await mkdtemp(resolve(tmpdir(), prefix));
  const files = execFileSync("git", ["ls-tree", "-r", "--name-only", ref, "src"], { encoding: "utf8" }).trim().split("\n");
  for (const file of files) {
    await mkdir(dirname(resolve(scratch, file)), { recursive: true });
    await writeFile(resolve(scratch, file), execFileSync("git", ["show", `${ref}:${file}`]));
  }
  await symlink(resolve("node_modules"), resolve(scratch, "node_modules"));
  return scratch;
}
