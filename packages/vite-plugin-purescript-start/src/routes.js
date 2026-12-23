import fs from "node:fs";
import path from "node:path";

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
  const token =
    /--+(?![!#$%&*+./<=>?@\\^|~:-])[^\n]*|\{-|"""[\s\S]*?"{3,}|"(?:\\[\s\S]|[^"\\\n])*"|(?<![\w'])'(?:\\.|[^'\\\n])'/g;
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
function stripCommentsKeepStrings(source) {
  const token = /--+(?![!#$%&*+./<=>?@\\^|~:-])[^\n]*|\{-|"""[\s\S]*?"{3,}|"(?:\\.|[^"\\\n])*"/g;
  let result = "";
  let start = 0;
  for (let match; (match = token.exec(source)); ) {
    result += source.slice(start, match.index);
    if (match[0] === "{-") {
      const block = /\{-|-\}/g;
      block.lastIndex = token.lastIndex;
      let depth = 1;
      while (depth > 0) {
        const delimiter = block.exec(source);
        if (!delimiter) throw new Error("Unterminated PureScript comment");
        depth += delimiter[0] === "{-" ? 1 : -1;
      }
      token.lastIndex = block.lastIndex;
      result += source.slice(match.index, token.lastIndex).replace(/[^\n]/g, " ");
    } else if (match[0].startsWith('"""') || match[0].startsWith("--")) {
      result += match[0].replace(/[^\n]/g, " ");
    } else {
      result += match[0];
    }
    start = token.lastIndex;
  }
  return result + source.slice(start);
}

function extractRoutePattern(rawSrc, filePath) {
  const cleaned = stripCommentsKeepStrings(rawSrc);
  const match = /^routePattern\s*=\s*"([^"\n]*)"/m.exec(cleaned);
  if (!match) return null;
  const pattern = match[1];
  if (!pattern || !pattern.startsWith("/") || /[\s?#*\\<>:"|]/.test(pattern)) {
    throw routeError(
      filePath,
      `Invalid routePattern ${JSON.stringify(pattern)}: must start with "/" and contain no whitespace or invalid URL/path characters.`
    );
  }
  return pattern;
}

function parseCustomRoutePattern(pattern, filePath) {
  const isTrailingIndex = pattern.length > 1 && pattern.endsWith("/");
  const rawSegments = pattern.split("/").filter(Boolean);
  const params = [];
  const fileParts = [];
  const idParts = [];
  const urlParts = [];

  for (const seg of rawSegments) {
    if (seg === "$") {
      params.push("_splat");
      fileParts.push("$");
      idParts.push("$");
      urlParts.push("$");
      continue;
    }
    const isPathless = seg.startsWith("_") && seg.length > 1;
    const isBreakout = seg.endsWith("_") && !seg.startsWith("_") && seg.length > 1;
    const baseSeg = isBreakout ? seg.slice(0, -1) : seg;

    // Validate brace usage: only `{$paramName}` tokens may contain `{` or `}`.
    const strippedBraced = baseSeg.replace(/\{\$([A-Za-z][A-Za-z0-9_]*)\}/g, "");
    if (/[{}]/.test(strippedBraced)) {
      throw routeError(
        filePath,
        `Invalid routePattern ${JSON.stringify(pattern)}: braces may only wrap parameter names like "{$slug}".`
      );
    }

    // TanStack Router requires `{$param}` brace syntax whenever a segment mixes a param with
    // literal prefix/suffix text (e.g. `/og/$slug.png` -> `/og/{$slug}.png`), otherwise it
    // treats `"slug.png"` as the param name and leaves `params.slug === undefined`.
    const isBareSingleParam = /^\$([A-Za-z][A-Za-z0-9_]*)$/.test(baseSeg);
    let normalizedSeg = baseSeg;
    if (isBareSingleParam) {
      params.push(baseSeg.slice(1));
    } else if (baseSeg.includes("$")) {
      normalizedSeg = baseSeg.replace(
        /\{\$([A-Za-z][A-Za-z0-9_]*)\}|\$([A-Za-z][A-Za-z0-9_]*)/g,
        (_, braced, bare) => {
          const name = braced || bare;
          params.push(name);
          return `{$${name}}`;
        }
      );
      if (normalizedSeg.replace(/\{\$([A-Za-z][A-Za-z0-9_]*)\}/g, "").includes("$")) {
        throw routeError(
          filePath,
          `Invalid routePattern ${JSON.stringify(pattern)}: "$" must introduce a valid parameter name like "$slug" or "{$slug}" (or be a standalone "$" splat segment).`
        );
      }
    }

    // Escape literal dots for TanStack Router's file-based router-generator.
    const escaped = normalizedSeg.replaceAll(".", "[.]");
    fileParts.push(isBreakout ? `${escaped}_` : escaped);
    idParts.push(isBreakout ? `${normalizedSeg}_` : normalizedSeg);
    if (!isPathless) {
      urlParts.push(normalizedSeg);
    }
  }

  if (new Set(params).size !== params.length) {
    throw routeError(
      filePath,
      `Duplicate parameter name in routePattern ${JSON.stringify(pattern)}: ${params.join(", ")}.`
    );
  }

  return {
    params,
    routeId:
      idParts.length === 0
        ? "/"
        : isTrailingIndex
          ? "/" + idParts.join("/") + "/"
          : "/" + idParts.join("/"),
    routePath: urlParts.length === 0 ? "/" : "/" + urlParts.join("/"),
    tanstackRelFile:
      fileParts.length === 0
        ? "index.tsx"
        : isTrailingIndex
          ? `${fileParts.join("/")}/index.tsx`
          : `${fileParts.join("/")}.tsx`,
  };
}

/**
 * Whether a route is only `defineRoute` / `defineClientOnlyRoute` with `{ component = ... }`
 * (optionally wrapped in inline `restrictSSR` and/or followed by a `where` block). Its module
 * is then referenced only inside `RouteComponent`, so TanStack Router loads it lazily.
 */
function isPureComponentOnlyStaticRoute(srcText, route) {
  if (route.isRoot || route.isApi || route.isLayout || route.searchModule || route.viewModule) {
    return false;
  }
  const handleRe =
    "(?:\\(\\s*(?:[A-Za-z0-9_.]+\\.)?restrictSSR\\s+[A-Za-z0-9_.]+\\s+(?:\\$\\s*)?(?:[A-Za-z0-9_]+\\.)*\\w+\\s*\\)|(?:[A-Za-z0-9_]+\\.)*\\w+)";
  const binding = new RegExp(
    `^route\\s*=\\s*(?:[A-Za-z0-9_]+\\.)*(?:defineRoute|defineClientOnlyRoute)\\s+${handleRe}\\s+(?:\\$\\s*|\\(\\s*)?(?:[A-Za-z0-9_]+\\.)*defaultRoute\\s*\\{\\s*component\\s*=`,
    "m"
  ).exec(srcText);
  if (!binding) return false;
  const body = srcText.slice(binding.index + binding[0].length);
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if ("{[(".includes(ch)) depth++;
    else if (depth && "}])".includes(ch)) depth--;
    else if (!depth && ch === ",") return false;
    // Another record update or postfix operator (`# withServerMiddleware`) could follow this one;
    // a trailing `where` block or next top-level declaration is safe.
    else if (!depth && ch === "}") {
      return /^\s*\)?[ \t\r]*(?:\n\s*)*(?:$|\n\S|where\b)/.test(body.slice(i + 1));
    }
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
    const rawSrc = fs.readFileSync(file.absPath, "utf8");
    const srcText = routeSource(rawSrc);

    // A route named `UserSearch` can still have a type called `Search`.
    if (/^(?:route|apiRoute)\s*(?:::|=)/m.test(srcText)) {
      routeFiles.push({ ...file, rawSrc, srcText });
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

  const rootContextInfo = contextModulesByLayoutKey.get("Root") ?? null;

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

    const customPattern = extractRoutePattern(file.rawSrc, file.absPath);
    if (customPattern && (isRoot || isLayout)) {
      throw routeError(
        file.absPath,
        `routePattern is not supported on ${isRoot ? "Routes.Root" : "Layout*"} modules.`
      );
    }
    let params;
    let routeId;
    let routePath;
    let tanstackRelFile;

    if (customPattern) {
      const custom = parseCustomRoutePattern(customPattern, file.absPath);
      params = custom.params;
      routeId = custom.routeId;
      routePath = custom.routePath;
      tanstackRelFile = custom.tanstackRelFile;
    } else {
      params = parsed.map((p) => p.param).filter(Boolean);
      const fileParts = parsed.map((p) => p.filePart);
      const idParts = parsed.map((p) => p.idPart).filter(Boolean);
      const urlParts = parsed.map((p) => p.urlPart).filter(Boolean);

      const isNestedIndex = !isRoot && lastParsed.kind === "index" && idParts.length > 0;
      routeId = isRoot
        ? "__root__"
        : isNestedIndex
          ? "/" + idParts.join("/") + "/"
          : "/" + idParts.join("/");
      routePath = isRoot
        ? "__root__"
        : isLayout
          ? routeId
          : "/" + urlParts.join("/");
      tanstackRelFile = isRoot ? "__root.tsx" : `${fileParts.join("/")}.tsx`;
    }

    // Collect RootContext first; non-root parent contexts are resolved uniformly below
    // using the effective TanStack routeId hierarchy.
    const ancestorContexts = [];
    if (!isRoot && rootContextInfo) {
      ancestorContexts.push({ key: "Root", ...rootContextInfo });
    }

    const ownContext = contextModulesByLayoutKey.get(routeKey) ?? null;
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
      hasCustomPattern: Boolean(customPattern),
      pureStaticViewOnly: false,
    };

    const clash = routes.find((other) => other.handleName === route.handleName);
    if (clash) {
      throw routeError(route.absPath, `${clash.moduleName} and ${route.moduleName} would both be \`${route.handleName}\` in Generated.Routes. Rename one of them.`);
    }
    const idClash = routes.find((other) => other.routeId === route.routeId || other.tanstackRelFile === route.tanstackRelFile);
    if (idClash) {
      throw routeError(
        route.absPath,
        `${idClash.moduleName} and ${route.moduleName} both map to route "${route.routeId}" (${route.tanstackRelFile}). Use distinct route paths or routePattern values.`
      );
    }

    route.pureStaticViewOnly = isPureComponentOnlyStaticRoute(srcText, route);
    route.ssrMode = validateRouteHandleBinding(srcText, route);
    routes.push(route);
  }

  // Resolve TanStack parent-route ancestor contexts uniformly from each route's effective
  // routeId hierarchy (e.g. `/org/$orgId/settings` and `/org/$orgId/` inherit `/org/$orgId`,
  // while breakout `/posts_/new` does NOT inherit `/posts`, and children whose directory
  // parent relocated via `routePattern` don't inherit a non-parent).
  const byRouteId = new Map(routes.filter((r) => !r.isRoot).map((r) => [r.routeId, r]));
  for (const route of routes) {
    if (route.isRoot) continue;
    const idSegs = route.routeId.split("/").filter(Boolean);
    const maxPrefixLen = route.routeId.endsWith("/") && route.routeId !== "/" ? idSegs.length : idSegs.length - 1;
    for (let i = 1; i <= maxPrefixLen; i++) {
      const prefixId = "/" + idSegs.slice(0, i).join("/");
      const parent = byRouteId.get(prefixId);
      if (parent && parent !== route && parent.ownContext) {
        route.ancestorContexts.push({ key: parent.segments.join("."), ...parent.ownContext });
      }
    }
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

// Walk actual TanStack route ancestors uniformly via the effective routeId hierarchy,
// including ordinary parents and pathless layouts without context modules.
function parentSsr(route, byRouteId, aliases, rootRoute) {
  let contextMode;
  const parents = [];
  const idSegs = route.routeId.split("/").filter(Boolean);
  const maxPrefixLen = route.routeId.endsWith("/") && route.routeId !== "/" ? idSegs.length : idSegs.length - 1;
  for (let i = maxPrefixLen; i >= 1; i--) {
    const parent = byRouteId.get("/" + idSegs.slice(0, i).join("/"));
    if (parent && parent !== route) parents.push(parent);
  }
  for (const parent of parents) {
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
  if (!route.isRoot && rootRoute) {
    if (rootRoute.ssrMode && rootRoute.ssrMode !== "inherit") return rootRoute.ssrMode;
    if (rootRoute.ownContext?.hasSsrType) {
      contextMode ??= aliases.get(rootRoute.ownContext.moduleName) + ".SSR";
    }
  }
  return contextMode ?? "SSRFull";
}

/**
 * Generate PureScript `Generated.Routes` module with phantom-typed `RootHandle`, `RouteHandle`,
 * and `LayoutHandle` values (including inherited context rows and SSR modes).
 */
export function renderGeneratedRoutesPurs(routes) {
  const rootRoute = routes.find((r) => r.isRoot) ?? null;
  const nonRoot = routes.filter((r) => !r.isRoot);
  const regularRoutes = nonRoot.filter((r) => !r.isLayout);
  const layoutRoutes = nonRoot.filter((r) => r.isLayout);

  const needsUnit = routes.some((r) => !r.searchModule);
  const needsPlainRoute = regularRoutes.some((r) => !r.searchModule);
  const needsSearchRoute = regularRoutes.some((r) => r.searchModule);
  const needsPlainLayout = layoutRoutes.some((r) => !r.searchModule);
  const needsSearchLayout = layoutRoutes.some((r) => r.searchModule);
  const needsPlainRoot = Boolean(rootRoute && !rootRoute.searchModule);
  const needsSearchRoot = Boolean(rootRoute && rootRoute.searchModule);

  const ctxAliases = new Map();
  for (const r of routes) {
    for (const c of r.ancestorContexts) {
      if (!ctxAliases.has(c.moduleName)) {
        ctxAliases.set(c.moduleName, makeAlias("Ctx", c.key));
      }
    }
    if (r.ownContext && !ctxAliases.has(r.ownContext.moduleName)) {
      ctxAliases.set(r.ownContext.moduleName, makeAlias("Ctx", r.segments.join(".")));
    }
  }

  const byRouteId = new Map(nonRoot.map((r) => [r.routeId, r]));
  const inheritedModes = new Map(routes.map((r) => [r, r.isRoot ? "SSRFull" : parentSsr(r, byRouteId, ctxAliases, rootRoute)]));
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
  if (layoutRoutes.length > 0) routeImports.push("LayoutHandle");
  if (rootRoute) routeImports.push("RootHandle");
  for (const mode of modes) if (!mode.includes(".")) routeImports.push(mode);
  if (needsPlainRoute) routeImports.push("unsafeRouteHandle");
  if (needsSearchRoute) routeImports.push("unsafeRouteHandleWithSearch");
  if (needsPlainLayout) routeImports.push("unsafeLayoutHandle");
  if (needsSearchLayout) routeImports.push("unsafeLayoutHandleWithSearch");
  if (needsPlainRoot) routeImports.push("unsafeRootHandle");
  if (needsSearchRoot) routeImports.push("unsafeRootHandleWithSearch");
  if (routeImports.length > 0) {
    lines.push(`import TanStack.Router.Route (${routeImports.join(", ")})`);
  }

  const searchAlias = (handleName) =>
    `Search${handleName.charAt(0).toUpperCase()}${handleName.slice(1)}`;

  for (const r of routes) {
    if (r.searchModule) {
      lines.push(`import ${r.searchModule} as ${searchAlias(r.handleName)}`);
    }
  }

  for (const [modName, alias] of ctxAliases.entries()) {
    lines.push(`import ${modName} as ${alias}`);
  }

  lines.push("");

  for (const r of routes) {
    const paramsRow =
      r.params.length === 0
        ? "()"
        : `( ${r.params.map((p) => `${p} :: String`).join(", ")} )`;
    const parentCtxExpr = buildContextTypeExpr(r.ancestorContexts, ctxAliases);
    const ownCtxExpr = r.ownContext
      ? buildContextTypeExpr([r.ownContext], ctxAliases)
      : "()";
    const parentSsrExpr = inheritedModes.get(r);

    if (r.isRoot) {
      if (r.searchModule) {
        const alias = searchAlias(r.handleName);
        lines.push(`${r.handleName} :: RootHandle ${alias}.Search ${ownCtxExpr} ${parentSsrExpr}`);
        lines.push(`${r.handleName} = unsafeRootHandleWithSearch ${alias}.searchCodec`);
      } else {
        lines.push(`${r.handleName} :: RootHandle Unit ${ownCtxExpr} ${parentSsrExpr}`);
        lines.push(`${r.handleName} = unsafeRootHandle`);
      }
    } else if (r.isLayout) {
      if (r.searchModule) {
        const alias = searchAlias(r.handleName);
        lines.push(
          `${r.handleName} :: LayoutHandle "${r.routeId}" ${paramsRow} ${alias}.Search ${parentCtxExpr} ${ownCtxExpr} ${parentSsrExpr}`
        );
        lines.push(`${r.handleName} = unsafeLayoutHandleWithSearch "${r.routeId}" ${alias}.searchCodec`);
      } else {
        lines.push(
          `${r.handleName} :: LayoutHandle "${r.routeId}" ${paramsRow} Unit ${parentCtxExpr} ${ownCtxExpr} ${parentSsrExpr}`
        );
        lines.push(`${r.handleName} = unsafeLayoutHandle "${r.routeId}"`);
      }
    } else if (r.searchModule) {
      const alias = searchAlias(r.handleName);
      lines.push(
        `${r.handleName} :: RouteHandle "${r.routePath}" ${paramsRow} ${alias}.Search ${parentCtxExpr} ${ownCtxExpr} ${parentSsrExpr}`
      );
      lines.push(
        `${r.handleName} = unsafeRouteHandleWithSearch "${r.routeId}" "${r.routePath}" ${alias}.searchCodec`
      );
    } else {
      lines.push(
        `${r.handleName} :: RouteHandle "${r.routePath}" ${paramsRow} Unit ${parentCtxExpr} ${ownCtxExpr} ${parentSsrExpr}`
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

const routeHooks = `  ...(__psRoute.ssr !== null && __psRoute.ssr !== undefined ? { ssr: __psRoute.ssr } : {}),
  ...(__psRoute.serverMiddleware && __psRoute.serverMiddleware.length > 0
    ? { server: { middleware: __psRoute.serverMiddleware } }
    : {}),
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
            cause: ctx.cause ?? "enter",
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
            location: ctx.location,
            signal: ctx.abortController ? ctx.abortController.signal : undefined,
            preload: Boolean(ctx.preload),
            cause: ctx.cause ?? "enter",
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
 *   `autoCodeSplitting` loads the view when the page is first shown.
 * - Pure component-only static routes reference `__psRoute` ONLY inside `RouteComponent`,
 *   achieving automatic lazy splitting even in a single `.purs` file.
 */
export function renderTanStackRouteShim(route, shimAbsPath, pursOutputDir, styleFiles = [], projectRoot = process.cwd()) {
  const moduleEntry = path.join(pursOutputDir, route.moduleName, "index.js");
  const importSpec = toPosixImport(path.dirname(shimAbsPath), moduleEntry);

  if (route.isRoot) {
    const cssImports = styleFiles.map((cssEntry, idx) => {
      const cssImport = toStyleImportSpec(shimAbsPath, cssEntry, projectRoot);
      return `import __psStyleUrl${idx} from "${cssImport}";`;
    });
    const cssLinkEntries = styleFiles.map(
      (_, idx) => `  { rel: "stylesheet", href: __psStyleUrl${idx} },`
    );
    const hasCss = styleFiles.length > 0;
    const headProp = hasCss
      ? `  head: (ctx) => {
    const h = __psRoute.head
      ? __psRoute.head({
          params: ctx.params ?? {},
          loaderData: ctx.loaderData === undefined ? null : ctx.loaderData,
          context: ctx.match && ctx.match.context ? ctx.match.context : {},
          raw: ctx,
        })()
      : { meta: [], links: [], styles: [], scripts: [] };
    return {
      ...h,
      links: [...__psStyleLinks, ...(h.links || [])],
    };
  },`
      : `  ...(__psRoute.head
    ? {
        head: (ctx) =>
          __psRoute.head({
            params: ctx.params ?? {},
            loaderData: ctx.loaderData === undefined ? null : ctx.loaderData,
            context: ctx.match && ctx.match.context ? ctx.match.context : {},
            raw: ctx,
          })(),
      }
    : {}),`;

    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createRootRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";
${cssImports.length > 0 ? cssImports.join("\n") + "\n" : ""}${
      hasCss ? `\nconst __psStyleLinks = [\n${cssLinkEntries.join("\n")}\n];\n` : ""
    }
function ShellComponent(props) {
  return __psRoute.shellComponent
    ? React.createElement(__psRoute.shellComponent(), { children: props.children })
    : props.children;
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
        componentStack: props.info?.componentStack ?? null,
        reset: () => props.reset(),
      })
    : null;
}

export const Route = createRootRoute({
  ...(__psRoute.shellComponent ? { shellComponent: ShellComponent } : {}),
  component: RouteComponent,
  ...(__psRoute.ssr !== null && __psRoute.ssr !== undefined ? { ssr: __psRoute.ssr } : {}),
  ...(__psRoute.serverMiddleware && __psRoute.serverMiddleware.length > 0
    ? { server: { middleware: __psRoute.serverMiddleware } }
    : {}),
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
            cause: ctx.cause ?? "enter",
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
            location: ctx.location,
            signal: ctx.abortController ? ctx.abortController.signal : undefined,
            preload: Boolean(ctx.preload),
            cause: ctx.cause ?? "enter",
            raw: ctx,
          })(),
      }
    : {}),
${headProp}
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
    : {}),
  ...(__psRoute.pendingComponent ? { pendingComponent: PendingComponent } : {}),
${routeTiming}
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

  // A page with only a `component` (and optional static `ssr` restriction): TanStack Router loads all of it lazily.
  if (route.pureStaticViewOnly) {
    const staticSsrProp =
      route.ssrMode === "SSRClientOnly"
        ? "  ssr: false,\n"
        : route.ssrMode === "SSRDataOnly"
          ? '  ssr: "data-only",\n'
          : route.ssrMode === "SSRFull"
            ? "  ssr: true,\n"
            : "";
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";

function RouteComponent() {
  return React.createElement(__psRoute.component(), null);
}

export const Route = createFileRoute("${route.routeId}")({
${staticSsrProp}  component: RouteComponent,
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
        componentStack: props.info?.componentStack ?? null,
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

// TanStack Start removes API routes from the client's route tree, so the locale rewrite
// cannot ask the router which paths are API routes. Rank paths as the router does:
// static ("0") before constrained inline param ("1") before bare param ("2") before splat ("3").
function rankedRoutePaths(routes) {
  const rankSeg = (s) => {
    if (s === "$") return "3";
    if (/^\$[A-Za-z0-9_]+$|^\{\$[A-Za-z0-9_]+\}$/.test(s)) return "2";
    if (s.includes("$")) return "1";
    return "0";
  };
  const rank = (routePath) => routePath.split("/").map(rankSeg).join("");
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
import * as React from "react";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { routerOptions as __psRouterOpts } from "${importSpec}";

// [path, is an API route], the most specific path first.
const __routePaths = ${JSON.stringify(rankedRoutePaths(routes))};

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
    ...(__opts.dehydrate ? { dehydrate: () => __opts.dehydrate() } : {}),
    ...(__opts.hydrate ? { hydrate: (data) => __opts.hydrate(data)() } : {}),
    ...(typeof window === "undefined" && __opts.ssrNonce ? { ssr: { nonce: __opts.ssrNonce() } } : {}),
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

  const styleFiles = stylesheets !== undefined ? stylesheets : discoverStyleFiles(pursSrcDir);
  const expectedShims = new Set();
  for (const r of routes) {
    const shimPath = path.join(shimRoutesDir, r.tanstackRelFile);
    expectedShims.add(shimPath);
    const shimContent = renderTanStackRouteShim(r, shimPath, pursOutputDir, styleFiles, projectRoot);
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
