#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findSpagoWorkspace, syncPureScriptRoutes } from "./routes.js";

const HELP = `Usage: purs-start sync [options]

Generate Generated/Routes.purs and (unless --purs-only is set) TanStack Start route shims.

Options:
  --root <dir>           Project root directory (default: current working directory)
  --src <dir>            PureScript source directory relative to root (default: "src")
  --output <dir>         Compiled PureScript output directory (default: <workspace>/output)
  --generated-dir <dir>  Generated TanStack Start shim directory (default: ".tanstack-purs")
  --purs-only            Only write Generated/Routes.purs (skip .tanstack-purs shims)
  -h, --help             Show this help message
`;

export function runCli(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: "string" },
      src: { type: "string" },
      "purs-src-dir": { type: "string" },
      output: { type: "string" },
      "purs-output-dir": { type: "string" },
      "generated-dir": { type: "string" },
      "purs-only": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return { command: "help" };
  }

  const [command, ...rest] = positionals;
  if (command !== "sync") {
    throw new Error(`Unknown command "${command}". Run \`purs-start --help\` for usage.`);
  }
  if (rest.length > 0) {
    throw new Error(`Unexpected positional arguments: ${rest.join(" ")}`);
  }

  const root = path.resolve(values.root ?? process.cwd());
  const workspace = findSpagoWorkspace(root);
  const pursSrcDir = path.resolve(root, values.src ?? values["purs-src-dir"] ?? "src");
  const outputOpt = values.output ?? values["purs-output-dir"];
  const pursOutputDir = outputOpt ? path.resolve(root, outputOpt) : path.join(workspace, "output");
  const generatedDir = values["generated-dir"] ?? ".tanstack-purs";
  const shimRoutesDir = path.resolve(root, generatedDir, "routes");
  const pursOnly = Boolean(values["purs-only"]);

  const result = syncPureScriptRoutes({
    pursSrcDir,
    pursOutputDir,
    shimRoutesDir,
    projectRoot: root,
    pursOnly,
  });

  return { command: "sync", ...result };
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
})();

if (isMain) {
  try {
    runCli();
  } catch (err) {
    process.stderr.write(`[purs-start] ${err?.message ?? err}\n`);
    process.exitCode = 1;
  }
}
