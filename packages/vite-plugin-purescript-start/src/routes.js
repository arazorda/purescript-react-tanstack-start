import fs from "node:fs";
import path from "node:path";

function toKebab(str) {
  return str
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

/**
 * Convert a PascalCase PureScript segment name into a TanStack Router segment descriptor.
 * Special conventions:
 * - `Root` -> root layout (`__root`)
 * - `Index` -> index route (`index`)
 * - `Param<Name>` -> dynamic parameter (`$<name>`, param `<name> :: String`, e.g. `ParamPostId` -> `$postId`)
 * - `Layout<Name>` -> pathless layout (`_<kebab-name>`, e.g. `LayoutAuthenticated` -> `_authenticated`)
 * - `Splat` -> catch-all splat (`$`, param `_splat :: String`)
 */
export function parseRouteSegment(segment) {
  if (segment === "Root") {
    return { kind: "root", filePart: "__root", idPart: "__root__", urlPart: "", param: null };
  }
  if (segment === "Index") {
    return { kind: "index", filePart: "index", idPart: "", urlPart: "", param: null };
  }
  if (segment === "Splat") {
    return { kind: "splat", filePart: "$", idPart: "$", urlPart: "$", param: "_splat" };
  }
  if (segment.startsWith("Param") && segment.length > 5 && /^[A-Z]/.test(segment[5])) {
    const rest = segment.slice(5);
    const paramName = rest.charAt(0).toLowerCase() + rest.slice(1);
    return {
      kind: "param",
      filePart: `$${paramName}`,
      idPart: `$${paramName}`,
      urlPart: `$${paramName}`,
      param: paramName,
    };
  }
  if (segment.startsWith("Layout") && segment.length > 6 && /^[A-Z]/.test(segment[6])) {
    const rest = segment.slice(6);
    const layoutName = `_${toKebab(rest)}`;
    return {
      kind: "layout",
      filePart: layoutName,
      idPart: layoutName,
      urlPart: "",
      param: null,
    };
  }
  const kebab = toKebab(segment);
  return { kind: "static", filePart: kebab, idPart: kebab, urlPart: kebab, param: null };
}

function toCamelHandleName(segments) {
  const parts = segments.map((s) => {
    if (s.startsWith("Param") && s.length > 5 && /^[A-Z]/.test(s[5])) {
      return s.slice(5);
    }
    return s;
  });
  const joined = parts.join("");
  return joined.charAt(0).toLowerCase() + joined.slice(1);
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
function routeSource(source) {
  const token = /--[^\n]*|\{-|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\\n])'/g;
  let result = "";
  let start = 0;
  for (let match; (match = token.exec(source)); ) {
    result += source.slice(start, match.index);
    if (match[0] === "{-") {
      const block = /\{-|-\}/g;
      block.lastIndex = token.lastIndex;
      let depth = 1;
      while (depth) {
        const delimiter = block.exec(source);
        if (!delimiter) throw new Error("Unterminated PureScript comment");
        depth += delimiter[0] === "{-" ? 1 : -1;
      }
      token.lastIndex = block.lastIndex;
      result += source.slice(match.index, token.lastIndex).replace(/[^\n]/g, " ");
    } else {
      result += match[0].startsWith("--") ? " " : "0";
    }
    start = token.lastIndex;
  }
  return result + source.slice(start);
}

/**
 * Validate statically that a non-root PureScript route module binds its own
 * generated `RouteHandle` / `LayoutHandle` rather than accidentally copy-pasting another route's handle.
 * Supports optional `restrictSSR <Mode>` / `restrictLayoutSSR <Mode>` wrappers.
 */
export function validateRouteHandleBinding(srcText, route) {
  if (route.isRoot) return;
  const defineRe =
    /\b(defineRoute|defineRouteWithSearch|defineRouteWithContext|defineStaticRoute|defineStaticRouteWithSearch|defineClientOnlyRoute|defineSplitRoute|defineSplitRouteWithSearch|defineSplitStaticRoute|defineLayoutRoute|defineApiRoute|defineApiRouteWithMiddleware)\s+(?:\(\s*(?:[A-Za-z0-9_.]*\.)?(?:restrictSSR|restrictLayoutSSR)\s+([A-Za-z0-9_.]+)\s+(?:[A-Za-z0-9_]+\.)*([a-z][A-Za-z0-9_']*)\s*\)|(?:[A-Za-z0-9_]+\.)*([a-z][A-Za-z0-9_']*))/g;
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
      throw new Error(
        `[vite-plugin-purescript-start] Route handle mismatch in ${route.moduleName} (${route.absPath}): ` +
          `${fnName} was given handle "${usedHandle}", but this file corresponds to route "${route.routeId}" ` +
          `and must use handle "${route.handleName}".`
      );
    }
  }
  if (matches !== 1) return null;
  return mode ?? "inherit";
}

/**
 * Detect whether a single-file static route has no critical-chunk hooks (no loader,
 * beforeLoad, validateSearch, head, headers, ssr, pendingMs, staleTime, gcTime).
 * Pure component-only static routes can be imported exclusively inside `RouteComponent`
 * so TanStack Router's `autoCodeSplitting` moves 100% of the route into a lazy chunk.
 */
function isPureComponentOnlyStaticRoute(srcText, route) {
  if (route.isRoot || route.isApi || route.isLayout || route.searchModule || route.viewModule) {
    return false;
  }
  // Only optimize an unambiguous, direct record literal. A newline can be
  // followed by a record update, so it never terminates a field on its own.
  const binding = /^route\s*=\s*(?:\w+\.)?defineStaticRoute\s+(?:\w+\.)?\w+\s*\{/m.exec(srcText);
  if (!binding || /\brestrictSSR\b/.test(srcText)) return false;
  const body = srcText.slice(binding.index + binding[0].length);
  let depth = 0;
  let start = 0;
  const fields = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (depth === 0 && (ch === "," || ch === "}")) {
      fields.push(body.slice(start, i).trim());
      if (ch === "}") {
        return fields.length === 2 &&
          fields.some((f) => /^component\s*:/.test(f)) &&
          fields.some((f) => /^lifecycle\s*:\s*defaultStaticLifecycle$/.test(f)) &&
          /^(?:[ \t\r]*$|[ \t\r]*\n(?:\s*$|[^\s]))/.test(body.slice(i + 1));
      }
      start = i + 1;
    } else if ("{[(".includes(ch)) depth++;
    else if ("}])".includes(ch)) depth--;
  }
  return false;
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
export function scanPureScriptRoutes(pursSrcDir) {
  const routesRoot = path.join(pursSrcDir, "Routes");
  const files = walkPursFiles(routesRoot);

  const searchModulesByRouteKey = new Map();
  const viewModulesByRouteKey = new Map();
  const contextModulesByLayoutKey = new Map();
  const routeFiles = [];

  for (const file of files) {
    const last = file.segments[file.segments.length - 1];
    const srcText = routeSource(fs.readFileSync(file.absPath, "utf8"));

    // A route named `UserSearch` can still have a type called `Search`.
    if (/^(?:route|apiRoute)\s*(?:::|=)/m.test(srcText)) {
      routeFiles.push({ ...file, srcText });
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
      last.startsWith("Layout") &&
      last.endsWith("Context") &&
      last.length > 13 &&
      /\btype\s+Context\b/.test(srcText)
    ) {
      const baseSeg = last.slice(0, -7);
      const layoutKey = [...file.segments.slice(0, -1), baseSeg].join(".");
      const isOpenRow = /\btype\s+Context\s+[a-z][A-Za-z0-9_]*\s*=/.test(srcText);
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

  for (const file of routeFiles) {
    const srcText = file.srcText;
    const routeKey = file.segments.join(".");
    const moduleName = `Routes.${routeKey}`;
    const isRoot = file.segments.length === 1 && file.segments[0] === "Root";
    const parsed = file.segments.map(parseRouteSegment);
    const lastParsed = parsed[parsed.length - 1];
    const isLayout = !isRoot && lastParsed.kind === "layout";
    const isApi =
      /\bapiRoute\s*(::|=)/.test(srcText) && !/\broute\s*(::|=)/.test(srcText);

    const params = parsed.map((p) => p.param).filter(Boolean);
    const fileParts = parsed.map((p) => p.filePart);
    const idParts = parsed.map((p) => p.idPart).filter(Boolean);
    const urlParts = parsed.map((p) => p.urlPart).filter(Boolean);

    const isNestedIndex = !isRoot && lastParsed.kind === "index" && idParts.length > 0;
    const routeId = isRoot
      ? "__root__"
      : isNestedIndex
        ? "/" + idParts.join("/") + "/"
        : "/" + idParts.join("/");
    const routePath = isRoot
      ? "__root__"
      : isLayout
        ? routeId
        : "/" + urlParts.join("/");
    const tanstackRelFile = isRoot ? "__root.tsx" : `${fileParts.join("/")}.tsx`;

    // Collect ancestor pathless layout context modules (outermost -> innermost)
    const ancestorContexts = [];
    for (let i = 0; i < file.segments.length - 1; i++) {
      if (parsed[i].kind === "layout") {
        const ancestorKey = file.segments.slice(0, i + 1).join(".");
        const ctxInfo = contextModulesByLayoutKey.get(ancestorKey);
        if (ctxInfo) {
          ancestorContexts.push({ key: ancestorKey, ...ctxInfo });
        }
      }
    }

    const ownContext = isLayout ? contextModulesByLayoutKey.get(routeKey) ?? null : null;
    const searchModule = searchModulesByRouteKey.get(routeKey) ?? null;
    const viewModule = viewModulesByRouteKey.get(routeKey) ?? null;

    const route = {
      moduleName,
      absPath: file.absPath,
      segments: file.segments,
      handleName: toCamelHandleName(file.segments),
      isRoot,
      isLayout,
      isApi,
      routeId,
      routePath,
      tanstackRelFile,
      params,
      searchModule,
      viewModule,
      ancestorContexts,
      ownContext,
      pureStaticViewOnly: false,
    };

    const clash = routes.find((other) => other.handleName === route.handleName);
    if (clash) {
      throw routeError(route.absPath, `${clash.moduleName} and ${route.moduleName} would both be \`${route.handleName}\` in Generated.Routes. Rename one of them.`);
    }

    route.pureStaticViewOnly = isPureComponentOnlyStaticRoute(srcText, route);
    route.ssrMode = validateRouteHandleBinding(srcText, route);
    routes.push(route);
  }

  return routes;
}

function makeAlias(prefix, key) {
  return prefix + key.replace(/[^A-Za-z0-9]/g, "");
}

function buildContextTypeExpr(contexts, aliasMap) {
  if (!contexts || contexts.length === 0) return "()";
  if (contexts.length === 1) {
    const c = contexts[0];
    const alias = aliasMap.get(c.moduleName);
    return c.isOpenRow ? `(${alias}.Context ())` : `${alias}.Context`;
  }
  // Compose nested open rows outermost -> innermost: `CtxA.Context (CtxB.Context ())`
  let acc = "()";
  for (let i = contexts.length - 1; i >= 0; i--) {
    const c = contexts[i];
    const alias = aliasMap.get(c.moduleName);
    if (c.isOpenRow) {
      acc = `(${alias}.Context ${acc})`;
    } else if (acc === "()") {
      acc = `${alias}.Context`;
    } else {
      throw new Error(
        `[vite-plugin-purescript-start] Nested layout context ${c.moduleName} must be an open row synonym \`type Context r = ( ... | r )\` so nested layouts compose cleanly.`
      );
    }
  }
  return acc;
}

// Walk actual route ancestors, including ordinary parents and pathless
// layouts without context modules. A child's restriction is checked against
// the nearest inherited mode by CanRestrictSSR in the generated handle.
function parentSsr(route, byModule, aliases) {
  let contextMode;
  for (let n = route.segments.length - 1; n > 0; n--) {
    const parent = byModule.get("Routes." + route.segments.slice(0, n).join("."));
    if (!parent) continue;
    if (parent.ssrMode === null) {
      throw new Error(
        `Cannot infer SSR for ${parent.moduleName}. Bind its generated handle directly, with an optional inline restrictSSR or restrictLayoutSSR.`
      );
    }
    if (parent.ssrMode && parent.ssrMode !== "inherit") return parent.ssrMode;
    // A companion type cannot undo an actual restriction on an outer route.
    if (parent.ownContext?.hasSsrType) {
      contextMode ??= aliases.get(parent.ownContext.moduleName) + ".SSR";
    }
  }
  return contextMode ?? "SSRFull";
}

/**
 * Generate PureScript `Generated.Routes` module with phantom-typed `RouteHandle`
 * and `LayoutHandle` values (including inherited layout context rows and SSR modes).
 */
export function renderGeneratedRoutesPurs(routes) {
  const nonRoot = routes.filter((r) => !r.isRoot);
  const regularRoutes = nonRoot.filter((r) => !r.isLayout);
  const layoutRoutes = nonRoot.filter((r) => r.isLayout);

  const needsUnit = regularRoutes.some((r) => !r.searchModule);
  const needsSearchHandle = regularRoutes.some((r) => r.searchModule);
  const needsPlainHandle = regularRoutes.some((r) => !r.searchModule);
  const needsLayoutHandle = layoutRoutes.length > 0;

  const ctxAliases = new Map();
  for (const r of nonRoot) {
    for (const c of r.ancestorContexts) {
      if (!ctxAliases.has(c.moduleName)) {
        ctxAliases.set(c.moduleName, makeAlias("Ctx", c.key));
      }
    }
    if (r.ownContext && !ctxAliases.has(r.ownContext.moduleName)) {
      ctxAliases.set(r.ownContext.moduleName, makeAlias("Ctx", r.segments.join(".")));
    }
  }

  const byModule = new Map(nonRoot.map((r) => [r.moduleName, r]));
  const inheritedModes = new Map(nonRoot.map((r) => [r, parentSsr(r, byModule, ctxAliases)]));
  const modes = new Set(inheritedModes.values());

  const lines = [
    "-- | AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT",
    "module Generated.Routes where",
    "",
  ];

  if (needsUnit) {
    lines.push("import Data.Unit (Unit)");
  }

  const routeImports = [];
  if (regularRoutes.length > 0) routeImports.push("RouteHandle");
  if (needsLayoutHandle) routeImports.push("LayoutHandle", "unsafeLayoutHandle");
  for (const mode of modes) if (!mode.includes(".")) routeImports.push(mode);
  if (needsPlainHandle) routeImports.push("unsafeRouteHandle");
  if (needsSearchHandle) routeImports.push("unsafeRouteHandleWithSearch");
  if (routeImports.length > 0) {
    lines.push(`import TanStack.Router.Route (${routeImports.join(", ")})`);
  }

  const searchAlias = (handleName) =>
    `Search${handleName.charAt(0).toUpperCase()}${handleName.slice(1)}`;

  for (const r of regularRoutes) {
    if (r.searchModule) {
      lines.push(`import ${r.searchModule} as ${searchAlias(r.handleName)}`);
    }
  }

  for (const [modName, alias] of ctxAliases.entries()) {
    lines.push(`import ${modName} as ${alias}`);
  }

  lines.push("");

  for (const r of nonRoot) {
    const paramsRow =
      r.params.length === 0
        ? "()"
        : `( ${r.params.map((p) => `${p} :: String`).join(", ")} )`;
    const parentCtxExpr = buildContextTypeExpr(r.ancestorContexts, ctxAliases);
    const parentSsrExpr = inheritedModes.get(r);

    if (r.isLayout) {
      const ownCtxExpr = r.ownContext
        ? buildContextTypeExpr([r.ownContext], ctxAliases)
        : "()";
      lines.push(
        `${r.handleName} :: LayoutHandle "${r.routeId}" ${paramsRow} ${parentCtxExpr} ${ownCtxExpr} ${parentSsrExpr}`
      );
      lines.push(`${r.handleName} = unsafeLayoutHandle "${r.routeId}"`);
    } else if (r.searchModule) {
      const alias = searchAlias(r.handleName);
      lines.push(
        `${r.handleName} :: RouteHandle "${r.routePath}" ${paramsRow} ${alias}.Search ${parentCtxExpr} ${parentSsrExpr}`
      );
      lines.push(
        `${r.handleName} = unsafeRouteHandleWithSearch "${r.routeId}" "${r.routePath}" ${alias}.searchCodec`
      );
    } else {
      lines.push(
        `${r.handleName} :: RouteHandle "${r.routePath}" ${paramsRow} Unit ${parentCtxExpr} ${parentSsrExpr}`
      );
      lines.push(`${r.handleName} = unsafeRouteHandle "${r.routeId}" "${r.routePath}"`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function toPosixImport(fromDir, targetFile) {
  let rel = path.relative(fromDir, targetFile).replace(/\\/g, "/");
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return rel;
}

/**
 * Detect convention-based global stylesheets in `<pursSrcDir>` (`styles.css`, `app.css`).
 * Auto-imported via Vite `?url` in `__root.tsx` `head().links` for zero-FOUC SSR styling
 * with zero JS/TS files in app `src/`.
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

const routeHooks = `  ...(__psRoute.ssr !== null && __psRoute.ssr !== undefined ? { ssr: __psRoute.ssr } : {}),
  ...(__psRoute.validateSearch
    ? { validateSearch: (raw) => __psRoute.validateSearch(raw) }
    : {}),
  ...(__psRoute.beforeLoad
    ? {
        beforeLoad: (ctx) =>
          __psRoute.beforeLoad({
            params: ctx.params ?? {},
            search: ctx.search,
            context: ctx.context ?? {},
            location: ctx.location,
            signal: ctx.abortController ? ctx.abortController.signal : undefined,
            preload: Boolean(ctx.preload),
            raw: ctx,
          })(),
      }
    : {}),
  ...(__psRoute.loaderDeps
    ? { loaderDeps: ({ search }) => __psRoute.loaderDeps(search) }
    : {}),
  ...(__psRoute.loader
    ? {
        loader: (ctx) =>
          __psRoute.loader({
            params: ctx.params ?? {},
            deps: ctx.deps,
            context: ctx.context ?? {},
            signal: ctx.abortController ? ctx.abortController.signal : undefined,
            preload: Boolean(ctx.preload),
            raw: ctx,
          })(),
      }
    : {}),
  ...(__psRoute.head
    ? {
        head: (ctx) =>
          __psRoute.head({
            params: ctx.params ?? {},
            loaderData: ctx.loaderData === undefined ? null : ctx.loaderData,
            context: ctx.match && ctx.match.context ? ctx.match.context : {},
            raw: ctx,
          })(),
      }
    : {}),
  ...(__psRoute.headers
    ? {
        headers: (ctx) =>
          __psRoute.headers({
            params: ctx.params ?? {},
            loaderData: ctx.loaderData === undefined ? null : ctx.loaderData,
            context: ctx.match && ctx.match.context ? ctx.match.context : {},
            raw: ctx,
          }),
      }
    : {}),`;

const routeTiming = `  ...(__psRoute.pendingMs != null ? { pendingMs: __psRoute.pendingMs } : {}),
  ...(__psRoute.pendingMinMs != null ? { pendingMinMs: __psRoute.pendingMinMs } : {}),
  ...(__psRoute.staleTime != null ? { staleTime: __psRoute.staleTime } : {}),
  ...(__psRoute.gcTime != null ? { gcTime: __psRoute.gcTime } : {}),`;

/**
 * Generate thin TanStack Router shim file pointing at compiled PureScript ES module(s).
 *
 * Code-splitting strategy:
 * - Paired `*View.purs` routes import `__psView` ONLY inside top-level `RouteComponent`,
 *   `PendingComponent`, `NotFoundComponent`, `ErrorComponent` so TanStack Router's
 *   `autoCodeSplitting` moves 100% of UI code into lazy per-route chunks.
 * - Pure component-only static routes reference `__psRoute` ONLY inside `RouteComponent`,
 *   achieving automatic lazy splitting even in a single `.purs` file.
 */
export function renderTanStackRouteShim(route, shimAbsPath, pursOutputDir, styleFiles = []) {
  const moduleEntry = path.join(pursOutputDir, route.moduleName, "index.js");
  const importSpec = toPosixImport(path.dirname(shimAbsPath), moduleEntry);

  if (route.isRoot) {
    const cssImports = styleFiles.map((cssAbs, idx) => {
      const cssImport = toPosixImport(path.dirname(shimAbsPath), cssAbs);
      return `import __psStyleUrl${idx} from "${cssImport}?url";`;
    });
    const cssLinkEntries = styleFiles.map(
      (_, idx) => `  { rel: "stylesheet", href: __psStyleUrl${idx} },`
    );
    const hasCss = styleFiles.length > 0;
    const headProp = hasCss
      ? `  head: (ctx) => {
    const h = __psRoute.head ? __psRoute.head({ raw: ctx })() : { meta: [], links: [], scripts: [] };
    return {
      ...h,
      links: [...__psStyleLinks, ...(h.links || [])],
    };
  },`
      : `  ...(__psRoute.head ? { head: (ctx) => __psRoute.head({ raw: ctx })() } : {}),`;

    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createRootRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";
${cssImports.length > 0 ? cssImports.join("\n") + "\n" : ""}${
      hasCss ? `\nconst __psStyleLinks = [\n${cssLinkEntries.join("\n")}\n];\n` : ""
    }
function RouteComponent() {
  return React.createElement(__psRoute.component(), null);
}

function PendingComponent() {
  return __psRoute.pendingComponent
    ? React.createElement(__psRoute.pendingComponent(), null)
    : null;
}

function NotFoundComponent() {
  return __psRoute.notFoundComponent
    ? React.createElement(__psRoute.notFoundComponent(), null)
    : null;
}

function ErrorComponent(props) {
  return __psRoute.errorComponent
    ? React.createElement(__psRoute.errorComponent(), {
        error: props.error,
        reset: () => props.reset(),
      })
    : null;
}

export const Route = createRootRoute({
  component: RouteComponent,
${headProp}
  ...(__psRoute.headers ? { headers: () => __psRoute.headers() } : {}),
  ...(__psRoute.pendingComponent ? { pendingComponent: PendingComponent } : {}),
  ...(__psRoute.notFoundComponent ? { notFoundComponent: NotFoundComponent } : {}),
  ...(__psRoute.errorComponent ? { errorComponent: ErrorComponent } : {}),
});
`;
  }

  if (route.isApi) {
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import { createFileRoute } from "@tanstack/react-router";
import { apiRoute as __psApi } from "${importSpec}";

const __handlers = {};
const __methods = [
  ["get", "GET"],
  ["post", "POST"],
  ["put", "PUT"],
  ["patch", "PATCH"],
  ["delete", "DELETE"],
  ["head", "HEAD"],
  ["options", "OPTIONS"],
];
for (const [psKey, httpMethod] of __methods) {
  if (__psApi[psKey]) {
    __handlers[httpMethod] = (ctx) =>
      __psApi[psKey]({
        params: ctx.params ?? {},
        request: ctx.request,
        context: ctx.context ?? {},
      })();
  }
}

export const Route = createFileRoute("${route.routeId}")({
  server: {
    ...(__psApi.middleware ? { middleware: __psApi.middleware } : {}),
    handlers: __handlers,
  },
});
`;
  }

  // Pure static route with zero critical hooks -> 100% lazy code-split automatically
  if (route.pureStaticViewOnly) {
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";

function RouteComponent() {
  return React.createElement(__psRoute.component(), null);
}

export const Route = createFileRoute("${route.routeId}")({
  component: RouteComponent,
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
  return React.createElement(__psView.pendingComponent(), null);
}`);
      extraRouteFields.push(`  pendingComponent: PendingComponent,`);
    }
    if (hasNotFound) {
      extraViewFns.push(`function NotFoundComponent() {
  return React.createElement(__psView.notFoundComponent(), null);
}`);
      extraRouteFields.push(`  notFoundComponent: NotFoundComponent,`);
    }
    if (hasError) {
      extraViewFns.push(`function ErrorComponent(props) {
  return React.createElement(__psView.errorComponent(), {
    error: props.error,
    reset: () => props.reset(),
  });
}`);
      extraRouteFields.push(`  errorComponent: ErrorComponent,`);
    }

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
${extraRouteFields.length > 0 ? extraRouteFields.join("\n") + "\n" : ""}${routeHooks}
${routeTiming}
});
`;
  }

  // Standard single-file route
  return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";

function RouteComponent() {
  return React.createElement(__psRoute.component(), null);
}

function PendingComponent() {
  return __psRoute.pendingComponent
    ? React.createElement(__psRoute.pendingComponent(), null)
    : null;
}

function NotFoundComponent() {
  return __psRoute.notFoundComponent
    ? React.createElement(__psRoute.notFoundComponent(), null)
    : null;
}

function ErrorComponent(props) {
  return __psRoute.errorComponent
    ? React.createElement(__psRoute.errorComponent(), {
        error: props.error,
        reset: () => props.reset(),
      })
    : null;
}

export const Route = createFileRoute("${route.routeId}")({
  component: RouteComponent,
${routeHooks}
  ...(__psRoute.pendingComponent ? { pendingComponent: PendingComponent } : {}),
${routeTiming}
  ...(__psRoute.notFoundComponent ? { notFoundComponent: NotFoundComponent } : {}),
  ...(__psRoute.errorComponent ? { errorComponent: ErrorComponent } : {}),
});
`;
}

const generatedHeader = "AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT";

function ownedFile(filePath) {
  if (!fs.lstatSync(filePath).isFile()) return false;
  const firstLine = fs.readFileSync(filePath, "utf8").split("\n", 1)[0].trimEnd();
  return firstLine === "// " + generatedHeader || firstLine === "-- | " + generatedHeader;
}

function writeIfChanged(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    if (!ownedFile(filePath)) {
      throw new Error(`Refusing to overwrite a non-generated file: ${filePath}`);
    }
    const existing = fs.readFileSync(filePath, "utf8");
    if (existing === content) return false;
  }
  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

// TanStack Start removes API routes from the client's route tree, so the locale rewrite
// cannot ask the router which paths are API routes. Rank paths as the router does: static
// before param before splat, from the left.
function rankedRoutePaths(routes) {
  const rank = (routePath) =>
    routePath.split("/").map((s) => (s === "$" ? "2" : s.startsWith("$") ? "1" : "0")).join("");
  return routes
    .filter((r) => !r.isRoot && !r.isLayout)
    .map((r) => [r.routePath, r.isApi])
    .sort(([a], [b]) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0));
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
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { routerOptions as __psRouterOpts } from "${importSpec}";

// [path, is an API route], the most specific path first.
const __routePaths = ${JSON.stringify(rankedRoutePaths(routes))};

export function getRouter() {
  const router = createRouter({
    routeTree,
    defaultPreload: __psRouterOpts.defaultPreload,
    scrollRestoration: __psRouterOpts.scrollRestoration,
    notFoundMode: __psRouterOpts.notFoundMode,
    ...(__psRouterOpts.defaultPreloadStaleTime != null
      ? { defaultPreloadStaleTime: __psRouterOpts.defaultPreloadStaleTime }
      : {}),
    ...(__psRouterOpts.defaultStaleTime != null
      ? { defaultStaleTime: __psRouterOpts.defaultStaleTime }
      : {}),
    ...(__psRouterOpts.defaultGcTime != null
      ? { defaultGcTime: __psRouterOpts.defaultGcTime }
      : {}),
    ...(__psRouterOpts.defaultPendingMs != null
      ? { defaultPendingMs: __psRouterOpts.defaultPendingMs }
      : {}),
    ...(__psRouterOpts.defaultPendingMinMs != null
      ? { defaultPendingMinMs: __psRouterOpts.defaultPendingMinMs }
      : {}),
  });
  return __psRouterOpts.installLocales
    ? __psRouterOpts.installLocales(router, __routePaths)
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

/**
 * Generate `.tanstack-purs/start.js` from optional `<pursSrcDir>/Start.purs`.
 * Returns `null` when `src/Start.purs` does not exist.
 */
export function renderGeneratedStartJs({
  pursSrcDir,
  pursOutputDir,
  generatedStartFile,
}) {
  const hasStartPurs = fs.existsSync(path.join(pursSrcDir, "Start.purs"));
  if (!hasStartPurs) return null;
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

export const startInstance = createStart(() => ({
  defaultSsr: __psStartOpts.defaultSsr,
  ...(__reqMw.length > 0 ? { requestMiddleware: __reqMw } : {}),
  ...(__psStartOpts.functionMiddleware ? { functionMiddleware: __psStartOpts.functionMiddleware } : {}),
}));
`;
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
  pursOnly = false,
}) {
  const routes = scanPureScriptRoutes(pursSrcDir);

  const pursContent = renderGeneratedRoutesPurs(routes);
  const pursChanged = writeIfChanged(generatedPursFile, pursContent);
  // `vite dev` writes the rest after the modules it imports are compiled.
  if (pursOnly) return { routes, pursChanged };

  const routerContent = renderGeneratedRouterJs({
    pursSrcDir,
    pursOutputDir,
    generatedRouterFile,
    routes,
  });
  writeIfChanged(generatedRouterFile, routerContent);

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

  const styleFiles = discoverStyleFiles(pursSrcDir);
  const expectedShims = new Set();
  for (const r of routes) {
    const shimPath = path.join(shimRoutesDir, r.tanstackRelFile);
    expectedShims.add(shimPath);
    const shimContent = renderTanStackRouteShim(r, shimPath, pursOutputDir, styleFiles);
    writeIfChanged(shimPath, shimContent);
  }

  // Clean up stale shim files when a PureScript route is deleted/renamed
  if (fs.existsSync(shimRoutesDir)) {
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

  return { routes, pursChanged };
}
