import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createDevServer } from "./dev.js";
import { refreshPlugin } from "./refresh.js";
import { checkSources } from "./strict.js";
import {
  createRouteCache,
  findSpagoWorkspace,
  scanPureScriptRoutes,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
} from "./routes.js";
import {
  annotateClientPureStartCalls,
  isPureCompiledPureScriptModule,
  transformPureScriptStart,
} from "./transform.js";
import { splitPureScriptRouteModule } from "./route-split.js";
import { normalizePath } from "vite";
import { tanstackStart as tanstackStartPlugin } from "@tanstack/react-start/plugin/vite";

export {
  scanPureScriptRoutes,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
  transformPureScriptStart,
  splitPureScriptRouteModule,
  annotateClientPureStartCalls,
  isPureCompiledPureScriptModule,
};

const folderPattern = (folder) => {
  const normalized = path.posix
    .normalize(folder.replaceAll("\\", "/"))
    .replace(/^(\.\.\/)+|^\.\//g, "")
    .replace(/^\/+|\/+$/g, "");
  const seg = normalized || path.basename(folder);
  return new RegExp(`(^|/)${seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`);
};

// TanStack Start checks these after it has removed server code, and names the chain of
// imports that led to the module.
export const importProtection = (folders) => ({
  behavior: "error",
  include: folders.map(folderPattern),
  client: {
    specifiers: [/^node:/],
    // `Server`, `Server.*` and `*.Server`, which includes `TanStack.Start.Server`.
    files: ["**/*.server.*", /\/(Server(\.[\w']+)*|[\w.']+\.Server)\/(index|foreign[^/]*)\.js$/],
  },
});

const mergeLists = (base = [], extra = []) => [...base, ...extra];

export function mergeImportProtection(base, override) {
  if (!override) return base;
  return {
    ...base,
    ...override,
    include: mergeLists(base.include, override.include),
    client: {
      ...base.client,
      ...override.client,
      specifiers: mergeLists(base.client?.specifiers, override.client?.specifiers),
      files: mergeLists(base.client?.files, override.client?.files),
    },
  };
}

const isSkipBuildEnv = () => {
  const value = process.env.PURS_START_SKIP_BUILD;
  return value === "1" || value === "true";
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
// Pure framework runtime packages that do NOT import `#tanstack-router-entry`
// (excluding `@tanstack/react-start` and `@tanstack/start-*` which depend on app entry modules).
const FRAMEWORK_VENDOR_RE =
  /[\\/]node_modules[\\/](?:react|react-dom|scheduler|use-sync-external-store|@tanstack[\\/](?:react-router|router-core|history)|seroval|seroval-plugins)[\\/]/;

function hasLoaderCodeSplitting(tanstackStart) {
  const defaultBehavior = tanstackStart?.router?.codeSplittingOptions?.defaultBehavior;
  return Array.isArray(defaultBehavior) && defaultBehavior.some((group) => Array.isArray(group) && group.includes("loader"));
}

export function purescriptTanStackStart(options = {}) {
  const {
    pursSrcDir = "src",
    pursOutputDir,
    generatedDir = ".tanstack-purs",
    spagoPackage,
    autoBuild = true,
    buildCommand,
    strict = true,
    stylesheets,
    vendorChunk = true,
    tanstackStart = {},
  } = options;
  const splitLoader = hasLoaderCodeSplitting(tanstackStart);

  if (buildCommand !== undefined && (typeof buildCommand !== "string" || !buildCommand.trim())) {
    throw new Error("[vite-plugin-purescript-start] buildCommand must be a non-empty string");
  }
  if (
    stylesheets !== undefined &&
    (!Array.isArray(stylesheets) || stylesheets.some((s) => typeof s !== "string" || !s.trim()))
  ) {
    throw new Error("[vite-plugin-purescript-start] stylesheets must be an array of non-empty strings");
  }

  let paths;
  let compiled = false;
  let routeCache;

  const resolvePaths = (root, dev) => {
    const workspace = findSpagoWorkspace(root);
    const pursOutput = path.join(workspace, "output");
    paths = {
      root: path.resolve(root),
      workspace,
      source: path.resolve(root, pursSrcDir),
      coreFnOutput: pursOutput,
      // `buildCommand` can write somewhere else, but `vite dev` doesn't run it.
      output: pursOutputDir && !(dev && buildCommand) ? path.resolve(root, pursOutputDir) : pursOutput,
      shims: path.resolve(root, generatedDir, "routes"),
      generated: path.resolve(root, pursSrcDir, "Generated", "Routes.purs"),
    };
    routeCache = dev && autoBuild ? createRouteCache(paths.source) : undefined;
  };

  const sync = ({ pursOnly } = {}) =>
    syncPureScriptRoutes({
      pursSrcDir: paths.source,
      pursOutputDir: paths.output,
      shimRoutesDir: paths.shims,
      stylesheets,
      projectRoot: paths.root,
      pursOnly,
      splitLoader,
    }, routeCache);

  const check = () => {
    if (strict) checkSources(paths.source, { generated: paths.generated, allow: strict.allow });
  };

  const build = () => {
    if (!autoBuild || isSkipBuildEnv() || compiled) return;
    const options = { cwd: paths.workspace, stdio: "inherit" };
    const label = buildCommand ? `buildCommand "${buildCommand}"` : "spago build";
    const { error, status, signal } = buildCommand
      ? spawnSync(buildCommand, [], { ...options, shell: true })
      : spawnSync("spago", ["build", ...(spagoPackage ? ["-p", spagoPackage] : [])], options);
    if (error) throw new Error(`${label} could not start: ${error.message}`);
    if (status !== 0) throw new Error(`${label} failed with exit code ${status ?? signal}`);
    compiled = true;
  };

  const dev = createDevServer({
    paths: () => paths, spagoPackage, autoBuild, sync, check,
    invalidate: (file) => routeCache?.invalidate(file),
  });
  const transformedClientStartFiles = new Set();

  const isWithinOutput = (file) => {
    if (!paths?.output) return false;
    const normOutput = normalizePath(paths.output);
    return normalizePath(file).startsWith(`${normOutput}/`);
  };

  const isClientEnv = (env, id) =>
    !id.includes("tss-serverfn-split") &&
    (env?.config?.consumer === "client" || env?.name === "client");

  const parseRouteSplitQuery = (id) => {
    const qIdx = id.indexOf("?");
    if (qIdx === -1) return null;
    const params = new URLSearchParams(id.slice(qIdx + 1));
    const part = params.get("purs-route");
    if (part !== "meta" && part !== "view" && part !== "loader") return null;
    const splitRaw = params.get("split") || "";
    const splitParts = new Set(splitRaw.split(",").filter(Boolean));
    return {
      baseFile: id.slice(0, qIdx),
      part,
      splitNotFound: splitParts.has("nf"),
      splitError: splitParts.has("err"),
      splitLoader: splitParts.has("loader"),
    };
  };

  const plugin = {
    name: "vite-plugin-purescript-start",
    enforce: "pre",
    sharedDuringBuild: true,

    async config({ root = process.cwd() }, { command, isPreview } = {}) {
      resolvePaths(root, command === "serve");
      if (isPreview) return;
      if (command === "serve") return dev.start();
      // TanStack needs the entry files during config resolution. Vite may
      // evaluate that config again for each production environment.
      compiled = false;
      sync();
      check();
    },

    // Vite shares this instance only after resolving the environment configs.
    // Compile before the first bundle, including programmatic vite.build().
    buildApp() {
      compiled = false;
      build();
    },

    buildStart() {
      if (this.environment.mode === "build") build();
    },

    configEnvironment(name, envConfig) {
      if (!vendorChunk || name !== "client") return;
      const out = envConfig?.build?.rolldownOptions?.output ?? envConfig?.build?.rollupOptions?.output;
      const hasCustomChunking =
        Array.isArray(out) ||
        Boolean(out?.codeSplitting !== undefined || out?.manualChunks || out?.advancedChunks);
      if (hasCustomChunking) return;
      return {
        build: {
          rolldownOptions: {
            output: {
              codeSplitting: {
                groups: [
                  {
                    name: "framework",
                    test: FRAMEWORK_VENDOR_RE,
                    priority: 20,
                  },
                ],
              },
            },
          },
        },
      };
    },

    configureServer(server) {
      dev.configureServer(server);
      if (stylesheets === undefined) {
        server.watcher.on("all", (event, file) => {
          if (event !== "add" && event !== "unlink") return;
          const resolved = path.resolve(file);
          if (
            resolved === path.join(paths.source, "styles.css") ||
            resolved === path.join(paths.source, "app.css")
          ) {
            try {
              dev.stylesChanged();
            } catch (err) {
              server.config.logger.error(
                `[vite-plugin-purescript-start] Failed to sync after stylesheet change: ${err?.message ?? err}`
              );
            }
          }
        });
      }
    },

    hotUpdate: (update) => dev.hotUpdate(update),

    load(id) {
      const routeSplit = parseRouteSplitQuery(id);
      if (!routeSplit) return null;
      const { baseFile, part, splitNotFound, splitError, splitLoader: partSplitLoader } = routeSplit;
      const fallbackExport =
        part === "meta"
          ? `export { route } from ${JSON.stringify(baseFile)};\n`
          : part === "loader"
            ? `export { route as loader } from ${JSON.stringify(baseFile)};\n`
            : `export { route as view } from ${JSON.stringify(baseFile)};\n`;

      // Only split in client production builds; SSR and dev keep the single canonical
      // module intact so SSR, HMR, and Fast Refresh remain untouched.
      if (this.environment?.mode !== "build" || !isClientEnv(this.environment, id)) {
        return fallbackExport;
      }

      if (!fs.existsSync(baseFile)) return fallbackExport;
      const rawCode = fs.readFileSync(baseFile, "utf8");
      const splitResult = splitPureScriptRouteModule(rawCode, id, {
        part,
        splitNotFound,
        splitError,
        splitLoader: partSplitLoader,
      });
      if (!splitResult) return fallbackExport;
      return {
        ...splitResult,
        moduleSideEffects: isPureCompiledPureScriptModule(splitResult.code) ? false : undefined,
      };
    },

    transform(code, id) {
      const file = id.split("?")[0];
      if (!file.endsWith(".js")) return null;
      if (this.environment.mode === "dev") dev.load(this.environment.name, file, code);
      const isClient = isClientEnv(this.environment, id);
      const transformed = transformPureScriptStart(code, file, {
        isClient,
        coreFnDir: paths?.coreFnOutput,
      });

      if (transformed && isClient && this.environment?.mode === "build") {
        transformedClientStartFiles.add(id);
      }

      // Mark pure compiled PureScript `index.js` modules with `moduleSideEffects: false`
      // in client production builds so Rollup/Rolldown drops unused modules & re-export barrels.
      const pureModule =
        this.environment?.mode === "build" &&
        isClient &&
        isWithinOutput(file) &&
        path.basename(file) === "index.js" &&
        isPureCompiledPureScriptModule(transformed ? transformed.code : code);

      if (transformed) {
        return pureModule ? { ...transformed, moduleSideEffects: false } : transformed;
      }
      if (pureModule) {
        return { code, map: null, moduleSideEffects: false };
      }
      return null;
    },
  };

  const clientPureAnnotatePlugin = {
    name: "vite-plugin-purescript-start:client-pure-annotations",
    apply: "build",
    enforce: "post",
    applyToEnvironment: (environment) =>
      environment.config?.consumer === "client" || environment.name === "client",
    transform(code, id) {
      if (!transformedClientStartFiles.has(id)) return null;
      return annotateClientPureStartCalls(code);
    },
  };

  const baseProtection = importProtection([...new Set([pursOutputDir ?? "output", "output", generatedDir])]);

  return [
    plugin,
    refreshPlugin(() => paths),
    tanstackStartPlugin({
      ...tanstackStart,
      srcDirectory: generatedDir,
      importProtection: mergeImportProtection(baseProtection, tanstackStart.importProtection),
    }),
    clientPureAnnotatePlugin,
  ];
}
