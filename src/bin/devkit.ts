#!/usr/bin/env bun
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../../package.json" with { type: "json" };
import { runBuild } from "../build.ts";
import { runClone } from "../clone.ts";
import { CLOUD_USAGE, runCloud } from "../cloud/cli.ts";
import { runMcp } from "../cloud/mcp.ts";
import { PHASES, type Phase } from "../config.ts";
import { runDeploy } from "../deploy.ts";
import { STAGE_ENV } from "../deploy-targets/aws.ts";
import { runDev } from "../dev.ts";
import { runRelease } from "../release.ts";
import { runTarget } from "../run-target.ts";
import { pullSecrets, pushSecrets } from "../secrets.ts";
import { runSetup } from "../setup.ts";
import { offerUpdate, runUpdate } from "../update.ts";
import { runVersion } from "../version.ts";

const { values, positionals } = parseArgs({
  options: {
    open: { type: "boolean", default: false },
    plain: { type: "boolean", default: false },
    real: { type: "boolean", default: false },
    device: { type: "string" },
    dry: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
    stage: { type: "string" },
    since: { type: "string" },
    grep: { type: "string" },
    follow: { type: "boolean", default: false },
    to: { type: "string" },
    email: { type: "string" },
    "source-ip": { type: "string" },
    rotate: { type: "boolean", default: false },
    revoke: { type: "boolean", default: false },
    yes: { type: "boolean", short: "y", default: false },
    version: { type: "boolean", short: "v", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
  allowPositionals: true,
});

if (values.version) {
  console.log(pkg.version);
  process.exit(0);
}

const usage = `usage: devkit dev [platforms...]           run the dev processes (default)
       devkit dev:<platform>               run one platform, and whatever it needs
       devkit build [platforms...]         build every platform, in parallel
       devkit build:<platform>             build one platform
       devkit deploy [platforms...]        deploy every platform, in dependency order
       devkit deploy:<platform>            deploy one platform
       devkit cloud <command>              Devkit Cloud: bootstrap, init, status, logs, rollback, env, domains
       devkit mcp                          Devkit Cloud as an MCP server over stdio (status, deploys, logs, rollback)
       devkit setup [root] [--dry]         validate secrets, install, terraform init, run steps
       devkit clone <owner/repo> [dir]     clone, decrypt secrets, set up
       devkit version                      write the source version into every file that declares one
       devkit release <prefix>             tag this commit <prefix>-v<timestamp> and push it
       devkit secrets push|pull [root]     sync age-encrypted secrets
       devkit update [--dry]               update the global devkit and this project's dependency to the latest

  Platforms are whatever "devkit.dev", "devkit.build" and "devkit.deploy" name in package.json —
  typically web, mac, iphone, iwatch. Naming one also runs the platforms it declares in "needs".

  --open    open each dev process's URL in the browser once its port is live
  --plain   dev: print prefixed lines instead of the live board (automatic when not a terminal)
  --dry     print what would run without running it
  --verbose stream every line instead of drawing the live board (build, deploy)
  --stage   which stage an aws deploy or cloud command targets (default: the current branch's)
  --real    run a simulator against the real API instead of sample data
  --device  simulator to run on, overriding the configured one
  --version print the devkit version

${CLOUD_USAGE}`;

if (values.help) {
  console.log(usage);
  process.exit(0);
}

const [head, ...rest] = positionals;
// `devkit build:mac` and `devkit build mac` are the same thing — a colon is what a package.json
// script reads best, a positional is what a shell completes best.
const [command, suffix] = (head ?? "dev").split(":");
const platforms = [...(suffix ? [suffix] : []), ...(isPhase(command) ? rest : [])];

function isPhase(name: string | undefined): name is Phase {
  return PHASES.includes(name as Phase);
}

function chdirTo(dir?: string) {
  if (dir) process.chdir(resolve(dir));
}

try {
  await offerUpdate(command ?? "dev");
  switch (command) {
    case "dev": {
      await runDev(platforms, { open: values.open, dry: values.dry, plain: values.plain });
      break;
    }
    case "build": {
      await runBuild(platforms, { dry: values.dry, verbose: values.verbose });
      break;
    }
    case "deploy": {
      // Steps run as their own processes, so the stage travels to them through the environment.
      if (values.stage) process.env[STAGE_ENV] = values.stage;
      await runDeploy(platforms, { dry: values.dry, verbose: values.verbose });
      break;
    }
    case "mcp": {
      await runMcp();
      break;
    }
    case "cloud": {
      await runCloud(rest, {
        stage: values.stage,
        since: values.since,
        grep: values.grep,
        follow: values.follow,
        to: values.to,
        email: values.email,
        yes: values.yes,
        sourceIp: values["source-ip"],
        rotate: values.rotate,
        revoke: values.revoke,
      });
      break;
    }
    // Internal: how a `type`d step actually runs — spawned as its own process by the graph (or by
    // the dev supervisor) so it gets that step's own line on the board and its own log file.
    case "_run": {
      const [phase, name] = rest;
      if (!isPhase(phase) || !name) throw new Error("usage: devkit _run <phase> <platform>");
      await runTarget(phase, name, { real: values.real, device: values.device });
      break;
    }
    case "clone": {
      const [repo, dir] = rest;
      if (!repo) throw new Error("usage: devkit clone <owner/repo> [dir]");
      await runClone(repo, dir);
      break;
    }
    case "setup": {
      chdirTo(rest[0]);
      await runSetup(values.dry);
      break;
    }
    case "version": {
      await runVersion();
      break;
    }
    case "release": {
      await runRelease(rest[0] ?? "");
      break;
    }
    case "update": {
      await runUpdate(values.dry);
      break;
    }
    case "secrets": {
      const [action, dir] = rest;
      chdirTo(dir);
      if (action === "push") await pushSecrets();
      else if (action === "pull") await pullSecrets();
      else throw new Error("usage: devkit secrets push|pull [root]");
      break;
    }
    default:
      throw new Error(`Unknown command "${head}"\n\n${usage}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
