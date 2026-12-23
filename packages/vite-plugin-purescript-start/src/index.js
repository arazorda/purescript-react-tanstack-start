import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createDevServer } from "./dev.js";
import { refreshPlugin } from "./refresh.js";
import { checkSources } from "./strict.js";
import {
  findSpagoWorkspace,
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
    tanstackStart = {},
  } = options;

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
  const builtKeys = new Set();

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
  };

  const sync = ({ pursOnly } = {}) =>
    syncPureScriptRoutes({
      pursSrcDir: paths.source,
      pursOutputDir: paths.output,
      shimRoutesDir: paths.shims,
      stylesheets,
      projectRoot: paths.root,
      pursOnly,
    });

  const check = () => {
    if (strict) checkSources(paths.source, { generated: paths.generated, allow: strict.allow });
  };

  const build = () => {
    const key = `${paths.workspace}::${buildCommand ?? spagoPackage ?? ""}`;
    if (!autoBuild || isSkipBuildEnv() || builtKeys.has(key)) return;
    const options = { cwd: paths.workspace, stdio: "inherit" };
    const label = buildCommand ? `buildCommand "${buildCommand}"` : "spago build";
    const { error, status, signal } = buildCommand
      ? spawnSync(buildCommand, [], { ...options, shell: true })
      : spawnSync("spago", ["build", ...(spagoPackage ? ["-p", spagoPackage] : [])], options);
    if (error) throw new Error(`${label} could not start: ${error.message}`);
    if (status !== 0) throw new Error(`${label} failed with exit code ${status ?? signal}`);
    builtKeys.add(key);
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
      if (stylesheets === undefined) {
        server.watcher.on("all", (event, file) => {
          if (event !== "add" && event !== "unlink") return;
          const resolved = path.resolve(file);
          if (
            resolved === path.join(paths.source, "styles.css") ||
            resolved === path.join(paths.source, "app.css")
          ) {
            try {
              sync();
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

    transform(code, id) {
      const file = id.split("?")[0];
      if (!file.endsWith(".js")) return null;
      if (this.environment.mode === "dev") dev.load(this.environment.name, file, code);
      const isClient =
        !id.includes("tss-serverfn-split") &&
        (this.environment?.config?.consumer === "client" || this.environment?.name === "client");
      return transformPureScriptStart(code, file, {
        isClient,
        coreFnDir: paths?.coreFnOutput,
      });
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
  ];
}
