import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { $ } from "bun";
import pkg from "../package.json" with { type: "json" };

const NAME = "@elumixor/devkit";
const CHECK_FILE = resolve(homedir(), ".cache/devkit/update-check.json");
const CHECK_EVERY_MS = 60 * 60 * 1000;
const CHECK_TIMEOUT_MS = 1_500;
/** Commands that never prompt: `update` does it anyway, the rest run without a person watching. */
const QUIET_COMMANDS = new Set(["update", "mcp", "_run"]);

interface CheckState {
  checkedAt: number;
  latest: string;
  /** A version the user said no to — not asked about again. */
  declined?: string;
}

async function fetchLatest(signal?: AbortSignal): Promise<string> {
  const response = await fetch(`https://registry.npmjs.org/${NAME}/latest`, { signal });
  if (!response.ok) throw new Error(`npm registry answered ${response.status} for ${NAME}`);
  return ((await response.json()) as { version: string }).version;
}

/** True when `a` is a newer semver than `b`. */
function isNewer(a: string, b: string) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x?.[i] ?? 0) !== (y?.[i] ?? 0)) return (x?.[i] ?? 0) > (y?.[i] ?? 0);
  return false;
}

/**
 * Before a command runs in a terminal, offer to update devkit when a newer version is out, then
 * re-run the same command on the new version. The registry is asked at most once an hour.
 */
export async function offerUpdate(command: string) {
  if (QUIET_COMMANDS.has(command) || !process.stdin.isTTY || !process.stdout.isTTY) return;
  if (process.env.CI || process.env.DEVKIT_NO_UPDATE_CHECK) return;
  // A source checkout of devkit itself is released, not updated.
  if (!import.meta.dir.includes("node_modules")) return;

  const file = Bun.file(CHECK_FILE);
  let state: CheckState | undefined = (await file.exists()) ? await file.json().catch(() => undefined) : undefined;
  if (!state || Date.now() - state.checkedAt > CHECK_EVERY_MS) {
    const latest = await fetchLatest(AbortSignal.timeout(CHECK_TIMEOUT_MS)).catch(() => undefined);
    if (!latest) return;
    state = { ...state, checkedAt: Date.now(), latest };
    mkdirSync(dirname(CHECK_FILE), { recursive: true });
    await Bun.write(CHECK_FILE, JSON.stringify(state));
  }
  if (!isNewer(state.latest, pkg.version) || state.declined === state.latest) return;

  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`devkit ${pkg.version} -> ${state.latest} is out. Update now? [Y/n] `);
  prompt.close();
  if (/^n/i.test(answer.trim())) {
    await Bun.write(CHECK_FILE, JSON.stringify({ ...state, declined: state.latest }));
    return;
  }

  try {
    await runUpdate(false, state.latest);
  } catch (error) {
    console.error(`update failed: ${error instanceof Error ? error.message : error}`);
    return;
  }
  // The files under argv[1] are the new version now: run the same command on them.
  const child = Bun.spawn([process.execPath, ...process.argv.slice(1)], {
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, DEVKIT_NO_UPDATE_CHECK: "1" },
  });
  process.exit(await child.exited);
}

/**
 * Bring devkit to the newest published version: the global `devkit` on PATH always, and the
 * project's own dependency when the current directory declares one. A pinned version stays pinned.
 */
export async function runUpdate(dry = false, known?: string) {
  const latest = known ?? (await fetchLatest());

  console.log(`global: ${pkg.version} -> ${latest}`);
  // `--no-cache`: right after a release bun's cached manifest does not list the new version yet.
  if (!dry) await $`bun add -g --no-cache ${NAME}@${latest}`.quiet();

  const manifestPath = resolve("package.json");
  if (!existsSync(manifestPath)) return;
  const manifest = await Bun.file(manifestPath).json();
  const dev = manifest.devDependencies?.[NAME] as string | undefined;
  const spec = dev ?? (manifest.dependencies?.[NAME] as string | undefined);
  if (!spec) return;

  const pinned = /^\d/.test(spec);
  console.log(`${manifest.name ?? "project"}: ${spec} -> ${pinned ? "" : "^"}${latest}`);
  if (dry) return;
  const flags = [...(dev ? ["-d"] : []), ...(pinned ? ["--exact"] : [])];
  // `bun add` writes the spec verbatim, so a range has to be asked for as one.
  await $`bun add --no-cache ${flags} ${NAME}@${pinned ? "" : "^"}${latest}`.quiet();
}
