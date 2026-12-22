import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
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

/**
 * `tanstackStart()` for an app written in PureScript. `tanstackStart` takes its options.
 *
 * `buildCommand` replaces `spago build` for the first build and for each rebuild in
 * development. It runs in a shell, in `spagoCwd`. `autoBuild: false` turns both off.
 */
export function purescriptTanStackStart(options = {}) {
  const {
    pursSrcDir = "src",
    pursOutputDir = "output",
    generatedDir = ".tanstack-purs",
    shimRoutesDir,
    generatedPursFile,
    generatedRouterFile,
    generatedStartFile,
    spagoCwd,
    spagoPackage,
    autoBuild = true,
    buildCommand,
    tanstackStart = {},
  } = options;

  if (buildCommand !== undefined && (typeof buildCommand !== "string" || !buildCommand.trim())) {
    throw new Error("[vite-plugin-purescript-start] buildCommand must be a non-empty string");
  }
  const buildLabel = buildCommand ? `buildCommand "${buildCommand}"` : "spago build";

  let rootDir = process.cwd();
  let resolvedPursSrc;
  let resolvedPursOutput;
  let resolvedShimDir;
  let resolvedGenFile;
  let resolvedRouterFile;
  let resolvedStartFile;
  let resolvedSpagoCwd;
  let building = false;
  let rebuildQueued = false;

  // [file, args, options] for `spawn` and `spawnSync`.
  const buildSpawnArgs = () => {
    const spawnOptions = { cwd: resolvedSpagoCwd, stdio: "inherit" };
    if (buildCommand) return [buildCommand, [], { ...spawnOptions, shell: true }];
    const args = ["build"];
    if (spagoPackage) args.push("-p", spagoPackage);
    return ["spago", args, spawnOptions];
  };

  const runSyncBuild = () => {
    if (!autoBuild) return;
    const res = spawnSync(...buildSpawnArgs());
    if (res.error) throw new Error(`${buildLabel} could not start: ${res.error.message}`);
    if (res.status !== 0) {
      throw new Error(`${buildLabel} failed with exit code ${res.status ?? res.signal}`);
    }
  };

  const isOutputFile = (file) =>
    file.replace(/\\/g, "/").startsWith(`${resolvedPursOutput.replace(/\\/g, "/")}/`);

  const reload = (server) => {
    // `hotUpdate` hides output files from Vite, so drop the old modules here. The
    // server environments reload first: the browser asks them for the page.
    for (const environment of Object.values(server.environments)) {
      for (const [file, modules] of environment.moduleGraph.fileToModulesMap) {
        if (!isOutputFile(file)) continue;
        for (const mod of modules) environment.moduleGraph.invalidateModule(mod);
      }
      if (environment.name !== "client") environment.hot.send({ type: "full-reload" });
    }
    server.ws.send({ type: "full-reload" });
  };

  const runAsyncRebuild = (server) => {
    if (!autoBuild) return;
    if (building) {
      rebuildQueued = true;
      return;
    }
    building = true;
    const child = spawn(...buildSpawnArgs());
    // "close" follows "error", with a negative exit code.
    child.on("error", (error) => {
      server.config.logger.error(`${buildLabel} could not start: ${error.message}`);
    });
    child.on("close", (code) => {
      building = false;
      if (code === 0) {
        reload(server);
      } else {
        server.config.logger.error(`${buildLabel} failed with exit code ${code}`);
      }
      if (rebuildQueued) {
        rebuildQueued = false;
        runAsyncRebuild(server);
      }
    });
  };

  const syncAll = () => {
    syncPureScriptRoutes({
      pursSrcDir: resolvedPursSrc,
      pursOutputDir: resolvedPursOutput,
      shimRoutesDir: resolvedShimDir,
      generatedPursFile: resolvedGenFile,
      generatedRouterFile: resolvedRouterFile,
      generatedStartFile: resolvedStartFile,
    });
  };

  const resolvePaths = (root) => {
    rootDir = root;
    const resolvedGenDir = path.resolve(rootDir, generatedDir);
    resolvedPursSrc = path.resolve(rootDir, pursSrcDir);
    resolvedPursOutput = path.resolve(rootDir, pursOutputDir);
    resolvedShimDir = shimRoutesDir
      ? path.resolve(rootDir, shimRoutesDir)
      : path.join(resolvedGenDir, "routes");
    resolvedGenFile = generatedPursFile
      ? path.resolve(rootDir, generatedPursFile)
      : path.join(resolvedPursSrc, "Generated", "Routes.purs");
    resolvedRouterFile = generatedRouterFile
      ? path.resolve(rootDir, generatedRouterFile)
      : path.join(path.dirname(resolvedShimDir), "router.js");
    resolvedStartFile = generatedStartFile
      ? path.resolve(rootDir, generatedStartFile)
      : path.join(path.dirname(resolvedShimDir), "start.js");
    resolvedSpagoCwd = spagoCwd ? path.resolve(rootDir, spagoCwd) : rootDir;
  };

  let initialized = false;

  const runInitialBuildOnce = () => {
    const key = `${resolvedSpagoCwd}::${buildCommand ?? spagoPackage ?? ""}`;
    if (builtKeys.has(key)) return;
    builtKeys.add(key);
    runSyncBuild();
  };

  const plugin = {
    name: "vite-plugin-purescript-start",
    enforce: "pre",

    config(userConfig) {
      resolvePaths(userConfig.root ? path.resolve(userConfig.root) : process.cwd());
      syncAll();
      runInitialBuildOnce();
      initialized = true;
    },

    configResolved(config) {
      if (!initialized) {
        resolvePaths(config.root);
        syncAll();
        runInitialBuildOnce();
        initialized = true;
      }
    },

    configureServer(server) {
      server.watcher.add(resolvedPursSrc);
      server.watcher.on("all", (event, file) => {
        if (file.endsWith(".css") && (event === "add" || event === "unlink")) {
          syncAll();
          return;
        }
        if (!file.endsWith(".purs")) return;
        if (path.resolve(file) === resolvedGenFile) return;
        if (event === "add" || event === "unlink" || event === "change") {
          syncAll();
          runAsyncRebuild(server);
        }
      });
    },

    // A build writes its files one by one. Without this, Vite would load a new module
    // next to an old one it depends on, or the output of a failed build.
    hotUpdate({ file }) {
      if (autoBuild && isOutputFile(file)) return [];
    },

    transform(code, id) {
      const cleanId = id.split("?")[0];
      if (!cleanId.endsWith(".js")) return null;
      return transformPureScriptStart(code, cleanId);
    },
  };

  return [
    plugin,
    tanstackStartPlugin({
      srcDirectory: generatedDir,
      importProtection: importProtection([pursOutputDir, generatedDir]),
      ...tanstackStart,
    }),
  ];
}
