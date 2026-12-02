import { existsSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

/**
 * `PATH` with every `node_modules/.bin` from `dir` up to the filesystem root in front, nearest
 * first — what `bun run` and `npm run` give a script, so a raw command like `vite` finds the
 * project's own binary.
 */
export function withLocalBins(dir: string, path = ""): string {
  const bins: string[] = [];
  for (let current = resolve(dir); ; current = dirname(current)) {
    const bin = join(current, "node_modules", ".bin");
    if (existsSync(bin)) bins.push(bin);
    if (dirname(current) === current) break;
  }
  return [...bins, ...path.split(delimiter).filter(Boolean)].join(delimiter);
}
