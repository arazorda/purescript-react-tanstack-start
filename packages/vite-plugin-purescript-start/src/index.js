import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
import {
  scanPureScriptRoutes,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
} from "./routes.js";
import { transformPureScriptStart } from "./transform.js";

export {
  scanPureScriptRoutes,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
  transformPureScriptStart,
};

const builtKeys = new Set();

const FORBIDDEN_CLIENT_MODULE_PATTERNS = [
  /TanStack\.Start\.Server\/(index|foreign)\.js$/,
  /@tanstack\/react-start\/server/,
  /^node:/,
  // Import protection matching TanStack Start's `.server.ts` rule:
  // Any user PureScript module under `Server.*` or `*.Server` is strictly server-only.
  // (PureScript type-only imports from `Server.*` are erased and emit no JS import.)
  /\/(Server(\.[A-Za-z0-9]+)*|[A-Za-z0-9.]+\.Server)\/(index|foreign)\.js$/,
];

/**
 * Verify that no server-only PureScript module (`TanStack.Start.Server`, user `Server.*` /
 * `*.Server` modules), `@tanstack/react-start/server`, or `node:*` built-in survived
 * dead-code elimination into a client bundle chunk.
 */
export function assertNoServerModulesInClientBundle(moduleIds, chunkName = "client") {
  for (const modId of moduleIds) {
    const clean = modId.split("?")[0].replace(/\\/g, "/");
    for (const pat of FORBIDDEN_CLIENT_MODULE_PATTERNS) {
      if (pat.test(clean)) {
        throw new Error(
          `[vite-plugin-purescript-start] Server-only module leaked into client bundle chunk "${chunkName}": ${clean}. ` +
            `Move server-only logic inside a \`createServerFn*\`, \`createServerOnlyFn\`, or middleware \`.server\` block.`
        );
      }
    }
  }
}

/**
 * Vite plugin bridging PureScript ES module output (`output/` or `output-es/`)
 * with TanStack Start (`@tanstack/react-start/plugin/vite`).
 *
 * Place `purescriptTanStackStart(...)` BEFORE `tanstackStart(...)` in `vite.config.ts`.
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
  } = options;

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

  const runSyncBuild = () => {
    if (!autoBuild) return;
    const args = ["build"];
    if (spagoPackage) args.push("-p", spagoPackage);
    const res = spawnSync("spago", args, {
      cwd: resolvedSpagoCwd,
      stdio: "inherit",
    });
    if (res.status !== 0) {
      throw new Error(`spago build failed with exit code ${res.status}`);
    }
  };

  const runAsyncRebuild = (server) => {
    if (!autoBuild) return;
    if (building) {
      rebuildQueued = true;
      return;
    }
    building = true;
    const args = ["build"];
    if (spagoPackage) args.push("-p", spagoPackage);
    const child = spawn("spago", args, {
      cwd: resolvedSpagoCwd,
      stdio: "inherit",
    });
    child.on("close", (code) => {
      building = false;
      if (code === 0) {
        server.ws.send({ type: "full-reload" });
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
    const key = `${resolvedSpagoCwd}::${spagoPackage ?? ""}`;
    if (builtKeys.has(key)) return;
    builtKeys.add(key);
    runSyncBuild();
  };

  return {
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

    transform(code, id) {
      const cleanId = id.split("?")[0];
      if (!cleanId.endsWith(".js")) return null;
      return transformPureScriptStart(code, cleanId);
    },

    generateBundle(_options, bundle) {
      if (this.environment?.name !== "client") return;
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === "chunk" && Array.isArray(output.moduleIds)) {
          assertNoServerModulesInClientBundle(output.moduleIds, fileName);
        }
      }
    },
  };
}
