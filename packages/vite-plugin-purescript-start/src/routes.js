import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { stripPureScriptCommentsAndStrings } from "./purs-lexer.js";
import { planRoute, rankedRoutePaths, renderRoutes, resolveContexts } from "./route-compiler.generated.js";
export { parseRouteSegment } from "./route-compiler.generated.js";

/**
 * Walk upward from `from` to find the nearest Spago workspace root (`spago.yaml`
 * containing a `workspace:` section). Falls back to `path.resolve(from)`.
 */
export function findSpagoWorkspace(from) {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const file = path.join(dir, "spago.yaml");
    if (fs.existsSync(file) && /^workspace:/m.test(fs.readFileSync(file, "utf8"))) return dir;
    if (dir === path.dirname(dir)) return path.resolve(from);
  }
}

function walkPursFiles(dir, prefix = []) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      results.push(...walkPursFiles(path.join(dir, entry.name), [...prefix, entry.name]));
    } else if (entry.isFile() && entry.name.endsWith(".purs")) {
      const base = entry.name.slice(0, -5);
      results.push({
        absPath: path.join(dir, entry.name),
        segments: [...prefix, base],
      });
    }
  }
  return results.sort((a, b) => a.segments.join(".").localeCompare(b.segments.join(".")));
}

// Keep tokens in comments and string literals out of convention detection.
// Preserve newlines for top-level bindings and handle nested block comments.
const routeSource = (source) =>
  stripPureScriptCommentsAndStrings(source, { literalPlaceholder: "0", throwOnUnterminated: true });

/**
 * Validate statically that a PureScript route module binds its own generated handle
 * (`RouteHandle`, `LayoutHandle`, or `RootHandle`) rather than accidentally copy-pasting
 * another route's handle. Supports optional `restrictSSR` / `restrictLayoutSSR` / `restrictRootSSR`.
 */
export function validateRouteHandleBinding(srcText, route) {
  const defineRe =
    /\b(defineRoute|defineSplitRoute|defineClientOnlyRoute|defineLayoutRoute|defineParentRoute|defineRootRoute|defineApiRoute)\s+(?:\(\s*(?:[A-Za-z0-9_.]*\.)?(?:restrictSSR|restrictLayoutSSR|restrictRootSSR)\s+([A-Za-z0-9_.]+)\s+(?:\$\s*)?(?:[A-Za-z0-9_]+\.)*([a-z][A-Za-z0-9_']*)\s*\)|(?:[A-Za-z0-9_]+\.)*([a-z][A-Za-z0-9_']*))/g;
  let mode;
  let matches = 0;
  let match;
  while ((match = defineRe.exec(srcText)) !== null) {
    matches++;
    const fnName = match[1];
    const usedHandle = match[3] || match[4];
    if (match[2]) {
      mode = match[2].split(".").at(-1);
      if (!["SSRFull", "SSRDataOnly", "SSRClientOnly"].includes(mode)) {
        throw new Error(`Use a literal SSR mode in ${route.moduleName}`);
      }
    }
    if (usedHandle !== route.handleName) {
      const hasParamSegment = route.segments?.some(
        (s) => s.startsWith("Param") && s.length > 5 && /^[A-Z]/.test(s[5])
      );
      const paramHint =
        hasParamSegment || usedHandle.includes("Param")
          ? " (note: `Param` prefixes are stripped from generated handle names, e.g. `ParamId` -> `Id`)"
          : "";
      throw new Error(
        `[vite-plugin-purescript-start] Route handle mismatch in ${route.moduleName} (${route.absPath}): ` +
          `${fnName} was given handle "${usedHandle}", but this file corresponds to route "${route.routeId}" ` +
          `and must use handle "${route.handleName}"${paramHint}.`
      );
    }
  }
  if (matches !== 1) return null;
  return mode ?? "inherit";
}

// Strip line comments, nested block comments, and multiline triple-quoted strings while keeping
// single-line double-quoted string literals intact (so `--` inside `routePattern = "/a--b"` works).
const stripCommentsKeepStrings = (source) =>
  stripPureScriptCommentsAndStrings(source, { keepStrings: true, throwOnUnterminated: true });

function extractRoutePattern(rawSrc) {
  return /^routePattern\s*=\s*"([^"\n]*)"/m.exec(stripCommentsKeepStrings(rawSrc))?.[1] ?? null;
}

/**
 * Statically inspect a direct `default*Route { field = ... }` record update in a
 * PureScript route module so generated shims omit dead hook spreads and unused
 * component wrappers. Returns `null` for indirect/helper-constructed routes so
 * callers fall back conservatively to emitting all hooks.
 */
function analyzeStaticRouteConfig(srcText, route) {
  if (route.isApi) return null;

  const handleRe =
    "(?:\\(\\s*(?:[A-Za-z0-9_.]+\\.)?(?:restrictSSR|restrictLayoutSSR|restrictRootSSR)\\s+[A-Za-z0-9_.]+\\s+(?:\\$\\s*)?(?:[A-Za-z0-9_]+\\.)*\\w+\\s*\\)|(?:[A-Za-z0-9_]+\\.)*\\w+)";

  let targetName = "route";
  if (route.viewModule) {
    const routeAlias = /^route\s*=\s*([a-z][A-Za-z0-9_']*)\.route\b[ \t\r]*(?:$|\n)/m.exec(srcText);
    if (routeAlias) targetName = routeAlias[1];
  }

  const declStart = new RegExp(`^${targetName}\\s*=\\s*`, "m").exec(srcText);
  if (!declStart) return null;

  const declTail = srcText.slice(declStart.index + declStart[0].length);
  const nextTopLevel = /\n(?=\S)/.exec(declTail);
  let expr = (nextTopLevel ? declTail.slice(0, nextTopLevel.index) : declTail);

  const allowedDefs = route.viewModule
    ? "defineSplitRoute"
    : route.isRoot
      ? "defineRootRoute"
      : route.isLayout
        ? "defineLayoutRoute"
        : "defineRoute|defineClientOnlyRoute|defineParentRoute";
  const allowedDefaults = route.viewModule
    ? "defaultSplitRoute"
    : route.isRoot
      ? "defaultRootRoute"
      : route.isLayout
        ? "defaultLayoutRoute"
        : "defaultRoute|defaultLayoutRoute";

  let hasPrefixMw = false;
  if (/^(?:[A-Za-z0-9_]+\.)*withServerMiddleware\b/.test(expr)) {
    const defPos = new RegExp(`(?:\\$|\\()\\s*(?:[A-Za-z0-9_]+\\.)*(?:${allowedDefs})\\b`).exec(expr);
    if (!defPos) return null;
    expr = expr.slice(defPos.index + 1).trimStart();
    hasPrefixMw = true;
  }

  const headRe = new RegExp(
    `^(?:\\(\\s*)?(?:[A-Za-z0-9_]+\\.)*(${allowedDefs})\\s+${handleRe}\\s+(?:\\$\\s*|\\(\\s*)?(?:[A-Za-z0-9_]+\\.)*(?:${allowedDefaults})\\s*\\{`
  );
  const binding = headRe.exec(expr);
  if (!binding) return null;
  const defineFn = binding[1];

  // Walk `{ ... }` at nesting depth 0 to split top-level `field = expr` entries.
  const body = expr.slice(binding[0].length);
  const entries = [];
  let depth = 0;
  let entryStart = 0;
  let closeIdx = -1;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if ("{[(".includes(ch)) depth++;
    else if (depth && "}])".includes(ch)) depth--;
    else if (!depth && ch === ",") {
      entries.push(body.slice(entryStart, i));
      entryStart = i + 1;
    } else if (!depth && ch === "}") {
      entries.push(body.slice(entryStart, i));
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) return null;

  // Verify trailing expression after `}` has no unknown record updates or postfix wrappers;
  // allow closing parens, `.route`, `# withServerMiddleware ...`, `where` blocks, or next top-level decl.
  let after = body.slice(closeIdx + 1);
  // Capture the remainder of this top-level declaration (before next unindented line or `where`).
  const declEndMatch = /\n(?=\S|where\b)|\bwhere\b/.exec(after);
  const trailing = (declEndMatch ? after.slice(0, declEndMatch.index) : after).trim();

  let hasPostfixMw = false;
  if (trailing.length > 0) {
    let rem = trailing;
    // Strip optional closing parens and `.route` (for inline `(defineSplitRoute ...).route`).
    rem = rem.replace(/^\)+/, "").trim();
    if (route.viewModule && rem.startsWith(".route")) {
      rem = rem.slice(".route".length).trim();
    }
    rem = rem.replace(/^\)+/, "").trim();
    if (rem.length > 0) {
      // Allow `# withServerMiddleware ...` (single postfix middleware attachment, no further `#` or `{`).
      const mwTrail = /^#\s*(?:[A-Za-z0-9_]+\.)*withServerMiddleware\b([\s\S]*)$/.exec(rem);
      if (!mwTrail) return null;
      // Bail out if another postfix `#` or record update `{` follows after the middleware call.
      if (/[#{}]/.test(mwTrail[1])) return null;
      hasPostfixMw = true;
    }
  }

  // Require at least one `field = expr` entry (empty `{}` is a test stub / non-standard syntax).
  const fields = new Map();
  for (const rawEntry of entries) {
    const trimmed = rawEntry.trim();
    if (!trimmed) return null;
    const m = /^([a-z][A-Za-z0-9_']*)\s*=\s*([\s\S]+)$/.exec(trimmed);
    if (!m) return null;
    const [, fieldName, rhsRaw] = m;
    const rhs = rhsRaw.trim();
    let state = "expr";
    if (/^(?:[A-Za-z0-9_]+\.)*Nothing$/.test(rhs)) {
      state = "nothing";
    } else if (/^(?:[A-Za-z0-9_]+\.)*Just\b/.test(rhs)) {
      state = "just";
    }
    fields.set(fieldName, state);
  }

  if (fields.size === 0) return null;

  return {
    defineFn,
    fields,
    hasServerMiddleware: hasPrefixMw || hasPostfixMw,
  };
}

/**
 * Whether a route is only `defineRoute` / `defineClientOnlyRoute` with `{ component = ... }`
 * (optionally wrapped in inline `restrictSSR` and/or followed by a `where` block). Its module
 * is then referenced only inside `RouteComponent`, so TanStack Router loads it lazily.
 */
function isPureComponentOnlyStaticRoute(staticConfig, route) {
  if (
    !staticConfig ||
    route.isRoot ||
    route.isApi ||
    route.isLayout ||
    route.searchModule ||
    route.viewModule ||
    staticConfig.hasServerMiddleware
  ) {
    return false;
  }
  if (staticConfig.defineFn !== "defineRoute" && staticConfig.defineFn !== "defineClientOnlyRoute") {
    return false;
  }
  let sawComponent = false;
  for (const [name, state] of staticConfig.fields.entries()) {
    if (name === "component") {
      sawComponent = true;
    } else if (state !== "nothing") {
      return false;
    }
  }
  return sawComponent;
}

const routeError = (file, message) => Object.assign(new Error(message), { loc: { file, line: 1, column: 1 } });

/**
 * Scan `<pursSrcDir>/Routes/**\/*.purs` and return route descriptors.
 *
 * Companion module conventions (automatically paired without circular imports):
 * - `*Search.purs` (exporting `type|newtype|data Search` + `searchCodec`) -> paired URL search codec.
 * - `*View.purs` (exporting `view :: CompiledRouteView`) -> lazy code-split UI chunk.
 * - `Layout*Context.purs` (exporting `type Context` and optional `type SSR`) -> pathless layout context & SSR propagation.
 */
export function scanPureScriptRoutes(pursSrcDir, sourceCache) {
  const routesRoot = path.join(pursSrcDir, "Routes");
  const files = walkPursFiles(routesRoot);

  const searchModulesByRouteKey = new Map();
  const viewModulesByRouteKey = new Map();
  const contextModulesByLayoutKey = new Map();
  const routeFiles = [];

  for (const file of files) {
    const last = file.segments[file.segments.length - 1];
    let source = sourceCache?.get(file.absPath);
    if (!source) {
      const rawSrc = fs.readFileSync(file.absPath, "utf8");
      source = { rawSrc, srcText: routeSource(rawSrc) };
      sourceCache?.set(file.absPath, source);
    }
    const { srcText } = source;

    // A route named `UserSearch` can still have a type called `Search`.
    if (/^(?:route|apiRoute)\s*(?:::|=)/m.test(srcText)) {
      routeFiles.push({ ...file, source });
      continue;
    }

    if (last.endsWith("Search") && last.length > 6 && /\b(type|newtype|data)\s+Search\b/.test(srcText)) {
      const baseSeg = last.slice(0, -6);
      const routeKey = [...file.segments.slice(0, -1), baseSeg].join(".");
      searchModulesByRouteKey.set(routeKey, `Routes.${file.segments.join(".")}`);
      continue;
    }

    if (last.endsWith("View") && last.length > 4 && /\bview\s*(::|=)/.test(srcText)) {
      const baseSeg = last.slice(0, -4);
      const routeKey = [...file.segments.slice(0, -1), baseSeg].join(".");
      const sets = (field) => new RegExp(`\\b${field}\\b(?!\\s*(?:::|[:=]\\s*Nothing\\b))`).test(srcText);
      viewModulesByRouteKey.set(routeKey, {
        moduleName: `Routes.${file.segments.join(".")}`,
        hasPending: sets("pendingComponent"),
        hasNotFound: sets("notFoundComponent"),
        hasError: sets("errorComponent"),
      });
      continue;
    }

    if (
      last.endsWith("Context") &&
      last.length > 7 &&
      /\btype\s+Context\b/.test(srcText)
    ) {
      const baseSeg = last.slice(0, -7);
      const layoutKey = [...file.segments.slice(0, -1), baseSeg].join(".");
      const isOpenRow = /\btype\s+Context\s+(?:\(\s*[a-z][A-Za-z0-9_]*\s*::[^)]+\)|[a-z][A-Za-z0-9_]*)\s*=/.test(srcText);
      const hasSsrType = /\btype\s+SSR\b/.test(srcText);
      contextModulesByLayoutKey.set(layoutKey, {
        moduleName: `Routes.${file.segments.join(".")}`,
        isOpenRow,
        hasSsrType,
      });
      continue;
    }

    throw routeError(
      file.absPath,
      `Routes.${file.segments.join(".")} has no \`route\` or \`apiRoute\`. Every module under Routes is a page or an API route, or belongs to one. Move other modules out of ${routesRoot}.`
    );
  }

  const routeKeys = new Set(routeFiles.map((file) => file.segments.join(".")));
  for (const companions of [searchModulesByRouteKey, viewModulesByRouteKey, contextModulesByLayoutKey]) {
    for (const [routeKey, companion] of companions) {
      if (routeKeys.has(routeKey)) continue;
      const name = companion.moduleName ?? companion;
      throw routeError(path.join(pursSrcDir, `${name.replaceAll(".", "/")}.purs`), `${name} belongs to Routes.${routeKey}, which doesn't exist.`);
    }
  }

  const routes = [];
  const byHandle = new Map();
  const byId = new Map();
  const byShim = new Map();

  for (const file of routeFiles) {
    const { source } = file;
    const routeKey = file.segments.join(".");
    const companions = {
      ownContext: contextModulesByLayoutKey.get(routeKey) ?? null,
      searchModule: searchModulesByRouteKey.get(routeKey) ?? null,
      viewModule: viewModulesByRouteKey.get(routeKey) ?? null,
    };
    // Companion edits can change an otherwise unchanged route's split points.
    if (!source.route || !isDeepStrictEqual(source.companions, companions)) {
      source.route = describeRoute(file, routeKey, companions);
      source.companions = companions;
    }
    const route = source.route;
    const clash = byHandle.get(route.handleName);
    if (clash) {
      throw routeError(route.absPath, `${clash.moduleName} and ${route.moduleName} would both be \`${route.handleName}\` in Generated.Routes. Rename one of them.`);
    }
    const idClash = byId.get(route.routeId) ?? byShim.get(route.tanstackRelFile);
    if (idClash) {
      throw routeError(
        route.absPath,
        `${idClash.moduleName} and ${route.moduleName} both map to route "${route.routeId}" (${route.tanstackRelFile}). Use distinct route paths or routePattern values.`
      );
    }

    byHandle.set(route.handleName, route);
    byId.set(route.routeId, route);
    byShim.set(route.tanstackRelFile, route);
    routes.push(route);
  }

  const contexts = resolveContexts(routes);
  return routes.map((route, i) => ({ ...route, ancestorContexts: contexts[i] }));
}

function describeRoute({ absPath, segments, source }, key, companions) {
  const { rawSrc, srcText } = source;
  const customPattern = extractRoutePattern(rawSrc);
  const plan = planRoute((message) => {
    throw routeError(absPath, message);
  })(segments)(customPattern);
  const route = {
    moduleName: "Routes." + key,
    absPath,
    segments,
    ...plan,
    isApi: /\bapiRoute\s*(::|=)/.test(srcText) && !/\broute\s*(::|=)/.test(srcText),
    ...companions,
    ancestorContexts: [],
    hasCustomPattern: Boolean(customPattern),
  };
  route.staticConfig = analyzeStaticRouteConfig(srcText, route);
  route.pureStaticViewOnly = isPureComponentOnlyStaticRoute(route.staticConfig, route);
  route.ssrMode = validateRouteHandleBinding(srcText, route);
  return route;
}

export const renderGeneratedRoutesPurs = renderRoutes((message) => { throw new Error(message); });

function toPosixImport(fromDir, targetFile) {
  let rel = path.relative(fromDir, targetFile).replace(/\\/g, "/");
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return rel;
}

/**
 * Detect convention-based global stylesheets in `<pursSrcDir>` (`styles.css`, `app.css`).
 * Auto-imported via Vite `?url` in `__root.tsx` `head().links` for styles
 * that the server's HTML already links to.
 */
export function discoverStyleFiles(pursSrcDir) {
  const candidates = ["styles.css", "app.css"];
  const found = [];
  for (const name of candidates) {
    const abs = path.join(pursSrcDir, name);
    if (fs.existsSync(abs)) {
      found.push(abs);
    }
  }
  return found;
}

function toStyleImportSpec(shimAbsPath, entry, projectRoot) {
  const clean = entry.replace(/\?url$/, "");
  if (path.isAbsolute(clean)) {
    return `${toPosixImport(path.dirname(shimAbsPath), clean)}?url`;
  }
  if (clean.startsWith(".")) {
    const abs = path.resolve(projectRoot, clean);
    return `${toPosixImport(path.dirname(shimAbsPath), abs)}?url`;
  }
  const candidate = path.resolve(projectRoot, clean);
  if (fs.existsSync(candidate)) {
    return `${toPosixImport(path.dirname(shimAbsPath), candidate)}?url`;
  }
  return `${clean}?url`;
}

function formatStaticSsrLine(ssrMode) {
  if (ssrMode === "SSRClientOnly") return "  ssr: false,";
  if (ssrMode === "SSRDataOnly") return '  ssr: "data-only",';
  if (ssrMode === "SSRFull") return "  ssr: true,";
  return null;
}

/**
 * Render only the route hooks & timing options that `route` may actually define.
 * When `route.staticConfig` is `null` (indirect helper-built route), falls back
 * conservatively to emitting all runtime spread checks.
 */
function renderRouteOptionLines(route, { includeHead = true, includeLoader = true } = {}) {
  const cfg = route.staticConfig;
  const lines = [];

  // Helper: "always" (statically `Just`), "maybe" (dynamic or unknown), "never" (statically omitted/`Nothing`)
  const fieldPresence = (name) => {
    if (!cfg) return "maybe";
    const state = cfg.fields.get(name);
    if (!state || state === "nothing") return "never";
    if (state === "just") return "always";
    return "maybe";
  };

  // ssr
  if (cfg) {
    const ssrLine = formatStaticSsrLine(route.ssrMode);
    if (ssrLine) lines.push(ssrLine);
  } else {
    lines.push("  ...(__psRoute.ssr !== null && __psRoute.ssr !== undefined ? { ssr: __psRoute.ssr } : {}),");
  }

  // serverMiddleware
  if (!cfg || cfg.hasServerMiddleware) {
    lines.push(`  ...(__psRoute.serverMiddleware && __psRoute.serverMiddleware.length > 0
    ? { server: { middleware: __psRoute.serverMiddleware } }
    : {}),`);
  }

  // validateSearch
  if (!cfg) {
    lines.push("  ...(__psRoute.validateSearch ? { validateSearch: __psRoute.validateSearch } : {}),");
  } else if (route.searchModule) {
    lines.push("  validateSearch: __psRoute.validateSearch,");
  }

  // beforeLoad (non-Maybe function on layout/parent/root routes; Maybe on regular/split routes)
  const isLayoutLikeBeforeLoad =
    cfg && (cfg.defineFn === "defineLayoutRoute" || cfg.defineFn === "defineParentRoute" || cfg.defineFn === "defineRootRoute");
  const beforeLoadPresence = isLayoutLikeBeforeLoad
    ? cfg.fields.has("beforeLoad")
      ? "maybe"
      : "never"
    : fieldPresence("beforeLoad");
  if (beforeLoadPresence === "always") {
    lines.push("  beforeLoad: __psRoute.beforeLoad,");
  } else if (beforeLoadPresence === "maybe") {
    lines.push("  ...(__psRoute.beforeLoad ? { beforeLoad: __psRoute.beforeLoad } : {}),");
  }

  // loaderDeps (only active when loader is defined; if staticConfig omits loaderDeps, wireUnit decodes undefined -> unit)
  const loaderPresence = fieldPresence("loader");
  const hasExplicitLoaderDeps = cfg ? cfg.fields.has("loaderDeps") : true;
  if (!cfg) {
    lines.push("  ...(__psRoute.loaderDeps ? { loaderDeps: __psRoute.loaderDeps } : {}),");
  } else if (loaderPresence !== "never" && hasExplicitLoaderDeps) {
    lines.push(
      loaderPresence === "always"
        ? "  loaderDeps: __psRoute.loaderDeps,"
        : "  ...(__psRoute.loaderDeps ? { loaderDeps: __psRoute.loaderDeps } : {}),"
    );
  }

  // loader
  if (includeLoader) {
    if (loaderPresence === "always") {
      lines.push("  loader: __psRoute.loader,");
    } else if (loaderPresence === "maybe") {
      lines.push("  ...(__psRoute.loader ? { loader: __psRoute.loader } : {}),");
    }
  }

  // head
  if (includeHead) {
    const headPresence = fieldPresence("head");
    if (headPresence === "always") {
      lines.push("  head: __psRoute.head,");
    } else if (headPresence === "maybe") {
      lines.push("  ...(__psRoute.head ? { head: __psRoute.head } : {}),");
    }
  }

  // headers (SSR-only: browsers never invoke route HTTP response headers)
  const headersPresence = fieldPresence("headers");
  if (headersPresence === "always") {
    lines.push("  ...(import.meta.env.SSR ? { headers: __psRoute.headers } : {}),");
  } else if (headersPresence === "maybe") {
    lines.push("  ...(import.meta.env.SSR && __psRoute.headers ? { headers: __psRoute.headers } : {}),");
  }

  // timing fields
  for (const field of ["pendingMs", "pendingMinMs", "staleTime", "gcTime"]) {
    const p = fieldPresence(field);
    if (p === "always") {
      lines.push(`  ${field}: __psRoute.${field},`);
    } else if (p === "maybe") {
      lines.push(`  ...(__psRoute.${field} != null ? { ${field}: __psRoute.${field} } : {}),`);
    }
  }

  return lines;
}

/**
 * Generate thin TanStack Router shim file pointing at compiled PureScript ES module(s).
 *
 * Code-splitting strategy:
 * - Paired `*View.purs` routes import `__psView` ONLY inside top-level `RouteComponent`,
 *   `PendingComponent`, `NotFoundComponent`, `ErrorComponent` so TanStack Router's
 *   `autoCodeSplitting` loads the view when the page is first shown.
 * - Pure component-only static routes reference `__psRoute` ONLY inside `RouteComponent`,
 *   achieving automatic lazy splitting even in a single `.purs` file.
 * - Single-file routes with metadata hooks (`head`, `loader`, `beforeLoad`, `validateSearch`,
 *   `headers`, etc.) import `?purs-route=meta` for route hooks and `?purs-route=view` for
 *   UI components so client production builds lazy-split the view automatically without
 *   requiring a second `*View.purs` file (and optionally `?purs-route=loader` when the app
 *   enables `"loader"` in TanStack Router's `codeSplittingOptions`).
 */
export function renderTanStackRouteShim(
  route,
  shimAbsPath,
  pursOutputDir,
  styleFiles = [],
  projectRoot = process.cwd(),
  { splitLoader = false } = {}
) {
  const moduleEntry = path.join(pursOutputDir, route.moduleName, "index.js");
  const importSpec = toPosixImport(path.dirname(shimAbsPath), moduleEntry);
  const cfg = route.staticConfig;

  const fieldPresence = (name) => {
    if (!cfg) return "maybe";
    const state = cfg.fields.get(name);
    if (!state || state === "nothing") return "never";
    if (state === "just") return "always";
    return "maybe";
  };

  if (route.isRoot) {
    const cssImports = styleFiles.map((cssEntry, idx) => {
      const cssImport = toStyleImportSpec(shimAbsPath, cssEntry, projectRoot);
      return `import __psStyleUrl${idx} from "${cssImport}";`;
    });
    const cssLinkEntries = styleFiles.map(
      (_, idx) => `  { rel: "stylesheet", href: __psStyleUrl${idx} },`
    );
    const hasCss = styleFiles.length > 0;
    const headPresence = fieldPresence("head");
    const headProp = hasCss
      ? headPresence === "never"
        ? `  head: () => ({ links: __psStyleLinks }),`
        : `  head: (ctx) => {
    const h = __psRoute.head
      ? __psRoute.head(ctx)
      : { meta: [], links: [], styles: [], scripts: [] };
    return {
      ...h,
      links: [...__psStyleLinks, ...(h.links || [])],
    };
  },`
      : null;

    const shellPresence = fieldPresence("shellComponent");
    const pendingPresence = fieldPresence("pendingComponent");
    const notFoundPresence = fieldPresence("notFoundComponent");
    const errorPresence = fieldPresence("errorComponent");

    const fns = [];
    const routeProps = [];

    if (shellPresence !== "never") {
      fns.push(`function ShellComponent(props) {
  return __psRoute.shellComponent
    ? React.createElement(__psRoute.shellComponent(), { children: props.children })
    : props.children;
}`);
      routeProps.push(
        shellPresence === "always"
          ? "  shellComponent: ShellComponent,"
          : "  ...(__psRoute.shellComponent ? { shellComponent: ShellComponent } : {}),"
      );
    }

    fns.push(`function RouteComponent() {
  return React.createElement(__psRoute.component(), null);
}`);
    routeProps.push("  component: RouteComponent,");

    routeProps.push(...renderRouteOptionLines(route, { includeHead: !hasCss }));
    if (headProp) routeProps.push(headProp);

    if (pendingPresence !== "never") {
      fns.push(`function PendingComponent() {
  return __psRoute.pendingComponent
    ? React.createElement(__psRoute.pendingComponent(), null)
    : null;
}`);
      routeProps.push(
        pendingPresence === "always"
          ? "  pendingComponent: PendingComponent,"
          : "  ...(__psRoute.pendingComponent ? { pendingComponent: PendingComponent } : {}),"
      );
    }
    if (notFoundPresence !== "never") {
      fns.push(`function NotFoundComponent() {
  return __psRoute.notFoundComponent
    ? React.createElement(__psRoute.notFoundComponent(), null)
    : null;
}`);
      routeProps.push(
        notFoundPresence === "always"
          ? "  notFoundComponent: NotFoundComponent,"
          : "  ...(__psRoute.notFoundComponent ? { notFoundComponent: NotFoundComponent } : {}),"
      );
    }
    if (errorPresence !== "never") {
      fns.push(`function ErrorComponent(props) {
  return __psRoute.errorComponent
    ? React.createElement(__psRoute.errorComponent(), {
        error: props.error,
        componentStack: props.info?.componentStack ?? null,
        reset: () => props.reset(),
      })
    : null;
}`);
      routeProps.push(
        errorPresence === "always"
          ? "  errorComponent: ErrorComponent,"
          : "  ...(__psRoute.errorComponent ? { errorComponent: ErrorComponent } : {}),"
      );
    }

    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createRootRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";
${cssImports.length > 0 ? cssImports.join("\n") + "\n" : ""}${
      hasCss ? `\nconst __psStyleLinks = [\n${cssLinkEntries.join("\n")}\n];\n` : ""
    }
${fns.join("\n\n")}

export const Route = createRootRoute({
${routeProps.join("\n")}
});
`;
  }

  if (route.isApi) {
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import { createFileRoute } from "@tanstack/react-router";
import { apiRoute as __psApi } from "${importSpec}";

export const Route = createFileRoute("${route.routeId}")({
  server: {
    ...(__psApi.middleware ? { middleware: __psApi.middleware } : {}),
    handlers: {
      ANY: (ctx) => __psApi.dispatch({
        params: ctx.params ?? {},
        request: ctx.request,
        context: ctx.context ?? {},
      })(),
    },
  },
});
`;
  }

  // A page with only a `component` (and optional static `ssr` restriction): TanStack Router loads all of it lazily.
  if (route.pureStaticViewOnly) {
    const staticSsrLine = formatStaticSsrLine(route.ssrMode);
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";

function RouteComponent() {
  return React.createElement(__psRoute.component(), null);
}

export const Route = createFileRoute("${route.routeId}")({
${staticSsrLine ? staticSsrLine + "\n" : ""}  component: RouteComponent,
});
`;
  }

  // Split route paired with `*View.purs` -> critical route chunk never imports UI view!
  if (route.viewModule) {
    const viewModName =
      typeof route.viewModule === "string" ? route.viewModule : route.viewModule.moduleName;
    const hasPending =
      typeof route.viewModule === "object" ? route.viewModule.hasPending : false;
    const hasNotFound =
      typeof route.viewModule === "object" ? route.viewModule.hasNotFound : false;
    const hasError =
      typeof route.viewModule === "object" ? route.viewModule.hasError : false;
    const viewEntry = path.join(pursOutputDir, viewModName, "index.js");
    const viewImportSpec = toPosixImport(path.dirname(shimAbsPath), viewEntry);

    const extraViewFns = [];
    const extraRouteFields = [];
    if (hasPending) {
      extraViewFns.push(`function PendingComponent() {
  return __psView.pendingComponent
    ? React.createElement(__psView.pendingComponent(), null)
    : null;
}`);
      extraRouteFields.push(`  pendingComponent: PendingComponent,`);
    }
    if (hasNotFound) {
      extraViewFns.push(`function NotFoundComponent() {
  return __psView.notFoundComponent
    ? React.createElement(__psView.notFoundComponent(), null)
    : null;
}`);
      extraRouteFields.push(`  notFoundComponent: NotFoundComponent,`);
    }
    if (hasError) {
      extraViewFns.push(`function ErrorComponent(props) {
  return __psView.errorComponent
    ? React.createElement(__psView.errorComponent(), {
        error: props.error,
        componentStack: props.info?.componentStack ?? null,
        reset: () => props.reset(),
      })
    : null;
}`);
      extraRouteFields.push(`  errorComponent: ErrorComponent,`);
    }

    const optionLines = renderRouteOptionLines(route);

    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";
import { view as __psView } from "${viewImportSpec}";

function RouteComponent() {
  return React.createElement(__psView.component(), null);
}
${extraViewFns.length > 0 ? "\n" + extraViewFns.join("\n\n") + "\n" : ""}
export const Route = createFileRoute("${route.routeId}")({
  component: RouteComponent,
${extraRouteFields.length > 0 ? extraRouteFields.join("\n") + "\n" : ""}${optionLines.join("\n")}
});
`;
  }

  // Single-file route with metadata hooks: split `?purs-route=meta` (critical hooks) from
  // `?purs-route=view` (lazy UI components) so TanStack Router code-splits the component automatically.
  const pendingPresence = fieldPresence("pendingComponent");
  const notFoundPresence = fieldPresence("notFoundComponent");
  const errorPresence = fieldPresence("errorComponent");
  const loaderPresence = fieldPresence("loader");

  // Only split `notFoundComponent`/`errorComponent` into `__psView` (and `loader` into `__psLoader`
  // when `splitLoader` is explicitly enabled) when statically `Just`, because TanStack Router only
  // splits direct `ObjectProperty` entries (not spread expressions).
  // `pendingComponent` stays on `__psRoute` because defaultCodeSplitGroupings does not split it.
  const splitNf = notFoundPresence === "always";
  const splitErr = errorPresence === "always";
  const splitLdr = Boolean(splitLoader && loaderPresence === "always");
  const splitFlags = [splitNf && "nf", splitErr && "err", splitLdr && "loader"].filter(Boolean).join(",");
  const splitSuffix = splitFlags ? `&split=${splitFlags}` : "";
  const metaImportSpec = `${importSpec}?purs-route=meta${splitSuffix}`;
  const viewImportSpec = `${importSpec}?purs-route=view${splitSuffix}`;
  const loaderImportSpec = splitLdr ? `${importSpec}?purs-route=loader${splitSuffix}` : null;

  const fns = [
    `function RouteComponent() {
  return React.createElement(__psView.component(), null);
}`,
  ];
  const routeProps = ["  component: RouteComponent,"];

  if (splitLdr) {
    fns.push(`function RouteLoader(ctx) {
  return __psLoader.loader(ctx);
}`);
    routeProps.push("  loader: RouteLoader,");
  }
  if (splitNf) {
    fns.push(`function NotFoundComponent() {
  return __psView.notFoundComponent
    ? React.createElement(__psView.notFoundComponent(), null)
    : null;
}`);
    routeProps.push("  notFoundComponent: NotFoundComponent,");
  }
  if (splitErr) {
    fns.push(`function ErrorComponent(props) {
  return __psView.errorComponent
    ? React.createElement(__psView.errorComponent(), {
        error: props.error,
        componentStack: props.info?.componentStack ?? null,
        reset: () => props.reset(),
      })
    : null;
}`);
    routeProps.push("  errorComponent: ErrorComponent,");
  }

  routeProps.push(...renderRouteOptionLines(route, { includeLoader: !splitLdr }));

  if (pendingPresence !== "never") {
    fns.push(`function PendingComponent() {
  return __psRoute.pendingComponent
    ? React.createElement(__psRoute.pendingComponent(), null)
    : null;
}`);
    routeProps.push(
      pendingPresence === "always"
        ? "  pendingComponent: PendingComponent,"
        : "  ...(__psRoute.pendingComponent ? { pendingComponent: PendingComponent } : {}),"
    );
  }
  if (notFoundPresence === "maybe") {
    fns.push(`function NotFoundComponent() {
  return __psRoute.notFoundComponent
    ? React.createElement(__psRoute.notFoundComponent(), null)
    : null;
}`);
    routeProps.push("  ...(__psRoute.notFoundComponent ? { notFoundComponent: NotFoundComponent } : {}),");
  }
  if (errorPresence === "maybe") {
    fns.push(`function ErrorComponent(props) {
  return __psRoute.errorComponent
    ? React.createElement(__psRoute.errorComponent(), {
        error: props.error,
        componentStack: props.info?.componentStack ?? null,
        reset: () => props.reset(),
      })
    : null;
}`);
    routeProps.push("  ...(__psRoute.errorComponent ? { errorComponent: ErrorComponent } : {}),");
  }

  return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${metaImportSpec}";
import { view as __psView } from "${viewImportSpec}";${
    loaderImportSpec ? `\nimport { loader as __psLoader } from "${loaderImportSpec}";` : ""
  }

${fns.join("\n\n")}

export const Route = createFileRoute("${route.routeId}")({
${routeProps.join("\n")}
});
`;
}

const generatedHeader = "AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT";

function isOwnedContent(content) {
  const newline = content.indexOf("\n");
  const firstLine = (newline === -1 ? content : content.slice(0, newline)).trimEnd();
  return firstLine === "// " + generatedHeader || firstLine === "-- | " + generatedHeader;
}

function ownedFile(filePath) {
  if (!fs.lstatSync(filePath).isFile()) return false;
  return isOwnedContent(fs.readFileSync(filePath, "utf8"));
}

function writeIfChanged(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    if (!fs.lstatSync(filePath).isFile()) {
      throw new Error(`Refusing to overwrite a non-generated file: ${filePath}`);
    }
    const existing = fs.readFileSync(filePath, "utf8");
    if (!isOwnedContent(existing)) {
      throw new Error(`Refusing to overwrite a non-generated file: ${filePath}`);
    }
    if (existing === content) return false;
  }
  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

/**
 * Generate `.tanstack-purs/router.js` from optional `<pursSrcDir>/Router.purs`.
 */
export function renderGeneratedRouterJs({
  pursSrcDir,
  pursOutputDir,
  generatedRouterFile,
  routes = [],
}) {
  const hasRouterPurs = fs.existsSync(path.join(pursSrcDir, "Router.purs"));
  if (hasRouterPurs) {
    const routerEntry = path.join(pursOutputDir, "Router", "index.js");
    const importSpec = toPosixImport(path.dirname(generatedRouterFile), routerEntry);
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { routerOptions as __psRouterOpts } from "${importSpec}";

// [path, is an API route], the most specific path first.
const __routePaths = ${JSON.stringify(rankedRoutePaths(routes).map(({ path, api }) => [path, api]))};

export function getRouter() {
  const __opts = typeof __psRouterOpts === "function" ? __psRouterOpts() : __psRouterOpts;
  const DefaultComponent = __opts.defaultComponent
    ? () => React.createElement(__opts.defaultComponent(), null)
    : undefined;
  const DefaultPendingComponent = __opts.defaultPendingComponent
    ? () => React.createElement(__opts.defaultPendingComponent(), null)
    : undefined;
  const DefaultNotFoundComponent = __opts.defaultNotFoundComponent
    ? () => React.createElement(__opts.defaultNotFoundComponent(), null)
    : undefined;
  const DefaultErrorComponent = __opts.defaultErrorComponent
    ? (props) =>
        React.createElement(__opts.defaultErrorComponent(), {
          error: props.error,
          componentStack: props.info?.componentStack ?? null,
          reset: () => props.reset(),
        })
    : undefined;
  const RouterWrap = __opts.wrap
    ? (props) => React.createElement(__opts.wrap(), { children: props.children })
    : undefined;
  const RouterInnerWrap = __opts.innerWrap
    ? (props) => React.createElement(__opts.innerWrap(), { children: props.children })
    : undefined;

  const router = createRouter({
    routeTree,
    defaultPreload: __opts.defaultPreload,
    scrollRestoration: __opts.scrollRestoration,
    defaultViewTransition: __opts.defaultViewTransition,
    defaultHashScrollIntoView: __opts.defaultHashScrollIntoView,
    notFoundMode: __opts.notFoundMode,
    trailingSlash: __opts.trailingSlash,
    caseSensitive: __opts.caseSensitive,
    ...(__opts.basepath != null ? { basepath: __opts.basepath } : {}),
    ...(__opts.defaultPreloadDelay != null
      ? { defaultPreloadDelay: __opts.defaultPreloadDelay }
      : {}),
    ...(__opts.defaultPreloadStaleTime != null
      ? { defaultPreloadStaleTime: __opts.defaultPreloadStaleTime }
      : {}),
    ...(__opts.defaultPreloadGcTime != null
      ? { defaultPreloadGcTime: __opts.defaultPreloadGcTime }
      : {}),
    ...(__opts.defaultStaleTime != null
      ? { defaultStaleTime: __opts.defaultStaleTime }
      : {}),
    ...(__opts.defaultGcTime != null
      ? { defaultGcTime: __opts.defaultGcTime }
      : {}),
    ...(__opts.defaultPendingMs != null
      ? { defaultPendingMs: __opts.defaultPendingMs }
      : {}),
    ...(__opts.defaultPendingMinMs != null
      ? { defaultPendingMinMs: __opts.defaultPendingMinMs }
      : {}),
    ...(DefaultComponent ? { defaultComponent: DefaultComponent } : {}),
    ...(DefaultPendingComponent ? { defaultPendingComponent: DefaultPendingComponent } : {}),
    ...(DefaultNotFoundComponent ? { defaultNotFoundComponent: DefaultNotFoundComponent } : {}),
    ...(DefaultErrorComponent ? { defaultErrorComponent: DefaultErrorComponent } : {}),
    ...(__opts.defaultOnCatch ? { defaultOnCatch: (err) => __opts.defaultOnCatch(err)() } : {}),
    ...(RouterWrap ? { Wrap: RouterWrap } : {}),
    ...(RouterInnerWrap ? { InnerWrap: RouterInnerWrap } : {}),
    ...(import.meta.env.SSR && __opts.dehydrate ? { dehydrate: () => __opts.dehydrate() } : {}),
    ...(__opts.hydrate ? { hydrate: (data) => __opts.hydrate(data)() } : {}),
    ...(import.meta.env.SSR && __opts.ssrNonce ? { ssr: { nonce: __opts.ssrNonce() } } : {}),
  });
  return __opts.installLocales
    ? __opts.installLocales(router, __routePaths)
    : router;
}
`;
  }

  return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    defaultPreload: "intent",
    scrollRestoration: true,
  });
}
`;
}

function validateStartModule(startPursPath) {
  const srcText = routeSource(fs.readFileSync(startPursPath, "utf8"));
  // Ignore `module ... where` export lists and `import ...` declarations when counting calls.
  const body = srcText
    .replace(/^module\b[\s\S]*?\bwhere\b/m, "")
    .replace(/^import\b[^\n]*(?:\n[ \t]+[^\n]*)*/gm, "");
  const calls = [...body.matchAll(/\bdefineStart(?:With)?\b/g)];
  if (calls.length === 0) return;
  if (calls.length > 1) {
    throw routeError(
      startPursPath,
      `src/Start.purs calls defineStart / defineStartWith ${calls.length} times. Call it at most once so StartContext is guaranteed to match startOptions.`
    );
  }
  // Ensure `startOptions` binds to that `defineStart` / `defineStartWith` call (not a separate `defineStartOptions`).
  const direct = /^startOptions\s*=\s*\(\s*(?:[A-Za-z0-9_]+\.)*defineStart(?:With)?\b[\s\S]*?\)\.options\b/m.test(body);
  const named = /^[ \t]*([a-z][A-Za-z0-9_']*)\s*=\s*(?:[A-Za-z0-9_]+\.)*defineStart(?:With)?\b/m.exec(body);
  const wiredFromNamed = named && new RegExp(`^startOptions\\s*=\\s*${named[1]}\\.options\\b`, "m").test(body);
  if (!direct && !wiredFromNamed) {
    throw routeError(
      startPursPath,
      `In src/Start.purs, \`startOptions\` must be bound directly to the \`.options\` field of the single \`defineStart\` / \`defineStartWith\` call so \`StartContext\` matches the active global middleware.`
    );
  }
}

/**
 * Generate `.tanstack-purs/start.js` from optional `<pursSrcDir>/Start.purs`.
 * Returns `null` when `src/Start.purs` does not exist.
 */
export function renderGeneratedStartJs({
  pursSrcDir,
  pursOutputDir,
  generatedStartFile,
}) {
  const startPursPath = path.join(pursSrcDir, "Start.purs");
  if (!fs.existsSync(startPursPath)) return null;
  validateStartModule(startPursPath);
  const startEntry = path.join(pursOutputDir, "Start", "index.js");
  const importSpec = toPosixImport(path.dirname(generatedStartFile), startEntry);
  return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import { createStart, createCsrfMiddleware } from "@tanstack/react-start";
import { startOptions as __psStartOpts } from "${importSpec}";

const __csrfMw =
  __psStartOpts.csrfProtection === "disabled"
    ? []
    : [createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" })];

const __reqMw = __csrfMw.concat(__psStartOpts.requestMiddleware || []);

const __fnMw = __psStartOpts.functionMiddleware || [];

export const startInstance = createStart(() => ({
  defaultSsr: __psStartOpts.defaultSsr,
  ...(__reqMw.length > 0 ? { requestMiddleware: __reqMw } : {}),
  ...(__fnMw.length > 0 ? { functionMiddleware: __fnMw } : {}),
}));
`;
}

// One cache per dev server. Only watcher-driven syncs use it. CLI and
// production builds always start with a fresh view of the filesystem.
export function createRouteCache(pursSrcDir) {
  const prefix = path.resolve(pursSrcDir, "Routes") + path.sep;
  const sources = new Map();
  return {
    sources,
    invalidate(file) {
      if (!file) sources.clear();
      else if (file.startsWith(prefix) && file.endsWith(".purs")) sources.delete(file);
      else return;
      this.routes = undefined;
    },
  };
}

/**
 * Generate `Generated/Routes.purs`, `.tanstack-purs/router.js`, optional
 * `.tanstack-purs/start.js`, and `.tanstack-purs/routes/**\/*.tsx` shims.
 */
export function syncPureScriptRoutes({
  pursSrcDir,
  pursOutputDir,
  shimRoutesDir,
  generatedPursFile = path.join(pursSrcDir, "Generated", "Routes.purs"),
  generatedRouterFile = path.join(path.dirname(shimRoutesDir), "router.js"),
  generatedStartFile = path.join(path.dirname(shimRoutesDir), "start.js"),
  stylesheets,
  projectRoot = path.dirname(pursSrcDir),
  pursOnly = false,
  splitLoader = false,
}, cache) {
  let routes = cache?.routes;
  let pursChanged = false;
  if (!routes) {
    routes = scanPureScriptRoutes(pursSrcDir, cache?.sources);
    pursChanged = writeIfChanged(generatedPursFile, renderGeneratedRoutesPurs(routes));
    if (cache) cache.routes = routes;
  }
  // Only publish shims once the corresponding modules have compiled.
  if (pursOnly) return { routes, pursChanged };

  const previous = cache?.published;
  // A partial write must force a full reconciliation on the next attempt.
  if (cache) cache.published = undefined;
  const hasRouter = fs.existsSync(path.join(pursSrcDir, "Router.purs"));
  if (!previous || routes !== previous.routes || hasRouter !== previous.hasRouter) {
    const routerContent = renderGeneratedRouterJs({
      pursSrcDir,
      pursOutputDir,
      generatedRouterFile,
      routes,
    });
    writeIfChanged(generatedRouterFile, routerContent);
  }

  const startContent = renderGeneratedStartJs({
    pursSrcDir,
    pursOutputDir,
    generatedStartFile,
  });
  if (startContent !== null) {
    writeIfChanged(generatedStartFile, startContent);
  } else if (fs.existsSync(generatedStartFile) && ownedFile(generatedStartFile)) {
    fs.unlinkSync(generatedStartFile);
  }

  const styleFiles = stylesheets !== undefined ? stylesheets : discoverStyleFiles(pursSrcDir);
  const stylesChanged = !isDeepStrictEqual(styleFiles, previous?.styleFiles);
  if (routes === previous?.routes && !stylesChanged) {
    cache.published = { ...previous, hasRouter };
    return { routes, pursChanged };
  }

  const expectedShims = new Map();
  for (const r of routes) {
    const shimPath = path.join(shimRoutesDir, r.tanstackRelFile);
    expectedShims.set(shimPath, r);
    if (!(r.isRoot && stylesChanged) && isDeepStrictEqual(r, previous?.shims.get(shimPath))) continue;
    const shimContent = renderTanStackRouteShim(r, shimPath, pursOutputDir, styleFiles, projectRoot, { splitLoader });
    writeIfChanged(shimPath, shimContent);
  }

  // Clean up stale shim files when a PureScript route is deleted/renamed
  if (previous) {
    for (const file of previous.shims.keys()) {
      if (!expectedShims.has(file) && fs.existsSync(file) && ownedFile(file)) fs.unlinkSync(file);
    }
  } else if (fs.existsSync(shimRoutesDir)) {
    const prune = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          prune(full);
        } else if (entry.name.endsWith(".tsx") && !expectedShims.has(full) && ownedFile(full)) {
          fs.unlinkSync(full);
        }
      }
    };
    prune(shimRoutesDir);
  }
  if (cache) cache.published = { routes, hasRouter, styleFiles, shims: expectedShims };

  return { routes, pursChanged };
}
