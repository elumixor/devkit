import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Service } from "./service.ts";

/** A project whose only `hello-bin` lives in `node_modules/.bin`, with a nested app directory. */
function project() {
  const root = mkdtempSync(join(tmpdir(), "devkit-bins-"));
  const bin = join(root, "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "hello-bin"), "#!/bin/sh\necho hello from local bin\n");
  chmodSync(join(bin, "hello-bin"), 0o755);
  mkdirSync(join(root, "apps", "web"), { recursive: true });
  return root;
}

function run(command: string, cwd: string) {
  const lines: string[] = [];
  return new Promise<{ state: string; lines: string[] }>((done) => {
    const service = new Service(
      { label: "t", command, cwd, color: "", open: false },
      { PATH: "/usr/bin:/bin" },
      {
        line: (text) => lines.push(text),
        note: () => {},
        changed: () => {
          if (service.state === "exited" || service.state === "crashed") {
            void service.stop();
            done({ state: service.state, lines });
          }
        },
        ready: () => {},
      },
    );
    service.start();
  });
}

test("a raw command finds the project's node_modules/.bin binary", async () => {
  const result = await run("hello-bin", project());
  expect(result.state).toBe("exited");
  expect(result.lines).toContain("hello from local bin");
});

test("a raw command in a nested cwd finds binaries hoisted to the root", async () => {
  const result = await run("hello-bin && pwd", join(project(), "apps", "web"));
  expect(result.state).toBe("exited");
  expect(result.lines.at(-1)).toEndWith(join("apps", "web"));
});
