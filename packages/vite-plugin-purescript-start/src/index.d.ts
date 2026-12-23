import type { PluginOption } from "vite";
import type { tanstackStart } from "@tanstack/react-start/plugin/vite";

export type TanStackStartOptions = NonNullable<Parameters<typeof tanstackStart>[0]>;

export interface StrictOptions {
  /** Module names or prefix globs (e.g. `"My.Module"`, `"Interop.*"`) allowed to use `foreign import` or `unsafe*`. */
  allow?: string[];
}

export interface PureScriptTanStackStartOptions {
  /** PureScript source directory relative to Vite root. Defaults to `"src"`. */
  pursSrcDir?: string;
  /** Compiled PureScript output directory relative to Vite root. Defaults to `<workspace>/output`. */
  pursOutputDir?: string;
  /** Generated TanStack Start shim directory relative to Vite root. Defaults to `".tanstack-purs"`. */
  generatedDir?: string;
  /** Spago workspace package to build (passed to `spago -p`). */
  spagoPackage?: string;
  /** Compile PureScript automatically in `vite dev` and `vite build`. Defaults to `true`. Set `PURS_START_SKIP_BUILD=1` to skip the `vite build` compile step when pre-built. */
  autoBuild?: boolean;
  /** Custom shell command replacing `spago build` during `vite build` (runs in spago workspace). */
  buildCommand?: string;
  /** Stop on `foreign import`, `unsafe*`, and internal `TanStack.*` imports. Defaults to `true`. */
  strict?: boolean | StrictOptions;
  /**
   * Stylesheets injected into the root `<head>` via Vite `?url` imports (local paths or package specifiers).
   * When omitted, auto-discovers `styles.css` and `app.css` in `pursSrcDir`. Pass `[]` to disable.
   */
  stylesheets?: string[];
  /**
   * Split React, TanStack Router/Start, and Seroval into a separate `framework-*.js` vendor chunk
   * on client builds for long-term browser caching across app deploys. Defaults to `true`.
   * Automatically skipped if custom `rolldownOptions.output.codeSplitting` / `manualChunks` is configured.
   */
  vendorChunk?: boolean;
  /** Options forwarded to `@tanstack/react-start`'s `tanstackStart()` Vite plugin. */
  tanstackStart?: Omit<TanStackStartOptions, "srcDirectory">;
}

export interface RouteDescriptor {
  moduleName: string;
  absPath: string;
  segments: string[];
  handleName: string;
  isRoot: boolean;
  isLayout: boolean;
  isApi: boolean;
  routeId: string;
  routePath: string;
  tanstackRelFile: string;
  params: string[];
  searchModule: string | null;
  viewModule:
    | {
        moduleName: string;
        hasPending: boolean;
        hasNotFound: boolean;
        hasError: boolean;
      }
    | null;
  ancestorContexts: Array<{
    key: string;
    moduleName: string;
    isOpenRow: boolean;
    hasSsrType: boolean;
  }>;
  ownContext: {
    moduleName: string;
    isOpenRow: boolean;
    hasSsrType: boolean;
  } | null;
  hasCustomPattern: boolean;
  pureStaticViewOnly: boolean;
  ssrMode: string | null;
}

export interface SyncPureScriptRoutesOptions {
  pursSrcDir: string;
  pursOutputDir: string;
  shimRoutesDir: string;
  generatedPursFile?: string;
  generatedRouterFile?: string;
  generatedStartFile?: string;
  stylesheets?: string[];
  projectRoot?: string;
  pursOnly?: boolean;
  splitLoader?: boolean;
}

export function purescriptTanStackStart(
  options?: PureScriptTanStackStartOptions
): PluginOption[];

export function scanPureScriptRoutes(pursSrcDir: string): RouteDescriptor[];

export function syncPureScriptRoutes(
  options: SyncPureScriptRoutesOptions
): { routes: RouteDescriptor[]; pursChanged: boolean };

export function validateRouteHandleBinding(
  srcText: string,
  route: Pick<RouteDescriptor, "isRoot" | "moduleName" | "absPath" | "handleName" | "routeId"> & {
    segments?: string[];
  }
): string | null;

export interface TransformPureScriptStartOptions {
  /** Prune dead `purs-backend-es` exports of server-only bindings for client environments. */
  isClient?: boolean;
  /** PureScript `output` directory containing `<Module>/corefn.json` for exact export resolution. */
  coreFnDir?: string;
  /** Explicit PureScript module exports override (primarily for tests). */
  pureScriptExports?: Iterable<string>;
}

export function transformPureScriptStart(
  code: string,
  id: string,
  options?: TransformPureScriptStartOptions
): { code: string; map: unknown } | null;

export interface SplitPureScriptRouteModuleOptions {
  part: "meta" | "view" | "loader";
  splitNotFound?: boolean;
  splitError?: boolean;
  splitLoader?: boolean;
  metaImportSpecifier?: string;
}

export function splitPureScriptRouteModule(
  code: string,
  id: string,
  options?: SplitPureScriptRouteModuleOptions
): { code: string; map: null } | null;

export function annotateClientPureStartCalls(
  code: string
): { code: string; map: unknown } | null;

export function isPureCompiledPureScriptModule(code: string): boolean;

export function importProtection(
  folders: string[]
): NonNullable<TanStackStartOptions["importProtection"]>;

export function mergeImportProtection(
  base: NonNullable<TanStackStartOptions["importProtection"]>,
  override?: TanStackStartOptions["importProtection"]
): NonNullable<TanStackStartOptions["importProtection"]>;
