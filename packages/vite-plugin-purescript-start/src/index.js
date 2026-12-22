import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createDevServer } from "./dev.js";
import { refreshPlugin } from "./refresh.js";
import { checkSources } from "./strict.js";
import {
  scanPureScriptRoutes,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
} from "./routes.js";
import { transformPureScriptStart } from "./transform.js";
import { tanstackStart as tanstackStartPlugin } from "@tanstack/react-start/plugin/vite";

export {
  scanPureScriptRoutes,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
  transformPureScriptStart,
};

const builtKeys = new Set();

// TanStack Start checks these after it has removed server code, and names the chain of
// imports that led to the module.
const importProtection = (folders) => ({
  behavior: "error",
  include: folders.map((folder) => new RegExp(`(^|/)${path.basename(folder).replace(/[^\w-]/g, "\\$&")}/`)),
  client: {
    specifiers: [/^node:/],
    // `Server`, `Server.*` and `*.Server`, which includes `TanStack.Start.Server`.
    files: ["**/*.server.*", /\/(Server(\.[\w']+)*|[\w.']+\.Server)\/(index|foreign)\.js$/],
  },
});

const findWorkspace = (from) => {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const file = path.join(dir, "spago.yaml");
    if (fs.existsSync(file) && /^workspace:/m.test(fs.readFileSync(file, "utf8"))) return dir;
    if (dir === path.dirname(dir)) return path.resolve(from);
  }
};

/**
 * `tanstackStart()` for an app written in PureScript. `tanstackStart` takes its options.
 *
 * `vite dev` compiles with `purs`. `buildCommand` replaces `spago build` in `vite build`: it
 * runs in a shell, in the folder of the spago workspace. `autoBuild: false` turns both off.
 *
 * `strict` stops code that the types can't check: `unsafe` functions, `foreign import`, and
 * the internal modules of this library. `strict: { allow: ["My.Module"] }` skips a module.
 */
export function purescriptTanStackStart(options = {}) {
  const {
    pursSrcDir = "src",
    pursOutputDir,
    generatedDir = ".tanstack-purs",
    spagoPackage,
    autoBuild = true,
    buildCommand,
    strict = true,
    tanstackStart = {},
  } = options;

  if (buildCommand !== undefined && (typeof buildCommand !== "string" || !buildCommand.trim())) {
    throw new Error("[vite-plugin-purescript-start] buildCommand must be a non-empty string");
  }

  let paths;

  const resolvePaths = (root, dev) => {
    const workspace = findWorkspace(root);
    const pursOutput = path.join(workspace, "output");
    paths = {
      workspace,
      source: path.resolve(root, pursSrcDir),
      // `buildCommand` can write somewhere else, but `vite dev` doesn't run it.
      output: pursOutputDir && !(dev && buildCommand) ? path.resolve(root, pursOutputDir) : pursOutput,
      shims: path.resolve(root, generatedDir, "routes"),
      generated: path.resolve(root, pursSrcDir, "Generated", "Routes.purs"),
    };
  };

  const sync = ({ pursOnly } = {}) =>
    syncPureScriptRoutes({ pursSrcDir: paths.source, pursOutputDir: paths.output, shimRoutesDir: paths.shims, pursOnly });

  const check = () => {
    if (strict) checkSources(paths.source, { generated: paths.generated, allow: strict.allow });
  };

  const build = () => {
    const key = `${paths.workspace}::${buildCommand ?? spagoPackage ?? ""}`;
    if (!autoBuild || builtKeys.has(key)) return;
    builtKeys.add(key);
    const options = { cwd: paths.workspace, stdio: "inherit" };
    const label = buildCommand ? `buildCommand "${buildCommand}"` : "spago build";
    const { error, status, signal } = buildCommand
      ? spawnSync(buildCommand, [], { ...options, shell: true })
      : spawnSync("spago", ["build", ...(spagoPackage ? ["-p", spagoPackage] : [])], options);
    if (error) throw new Error(`${label} could not start: ${error.message}`);
    if (status !== 0) throw new Error(`${label} failed with exit code ${status ?? signal}`);
  };

  const dev = createDevServer({ paths: () => paths, spagoPackage, autoBuild, sync, check });

  const plugin = {
    name: "vite-plugin-purescript-start",
    enforce: "pre",

    async config({ root = process.cwd() }, { command, isPreview } = {}) {
      resolvePaths(root, command === "serve");
      if (isPreview) return;
      if (command === "serve") return dev.start();
      sync();
      check();
      build();
    },

    configureServer(server) {
      dev.configureServer(server);
      server.watcher.on("all", (event, file) => {
        if (file.endsWith(".css") && (event === "add" || event === "unlink")) sync();
      });
    },

    hotUpdate: (update) => dev.hotUpdate(update),

    transform(code, id) {
      const file = id.split("?")[0];
      if (!file.endsWith(".js")) return null;
      if (this.environment.mode === "dev") dev.load(this.environment.name, file, code);
      return transformPureScriptStart(code, file);
    },
  };

  return [
    plugin,
    refreshPlugin(() => paths),
    tanstackStartPlugin({
      srcDirectory: generatedDir,
      importProtection: importProtection([pursOutputDir ?? "output", "output", generatedDir]),
      ...tanstackStart,
    }),
  ];
}
