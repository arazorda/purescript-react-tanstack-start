import fs from "node:fs";
import path from "node:path";

/**
 * Convert a PascalCase PureScript segment name into a kebab-case URL segment.
 * Special conventions:
 * - `Root` -> root layout (`__root`)
 * - `Index` -> index route (`index`)
 * - `Param<Name>` -> dynamic parameter (`$<name>`, param `<name> :: String`, e.g. `ParamPostId` -> `$postId`)
 * - `Splat` -> catch-all splat (`$`, param `_splat :: String`)
 */
export function parseRouteSegment(segment) {
  if (segment === "Root") {
    return { kind: "root", filePart: "__root", urlPart: "", param: null };
  }
  if (segment === "Index") {
    return { kind: "index", filePart: "index", urlPart: "", param: null };
  }
  if (segment === "Splat") {
    return { kind: "splat", filePart: "$", urlPart: "$", param: "_splat" };
  }
  if (segment.startsWith("Param") && segment.length > 5 && /^[A-Z]/.test(segment[5])) {
    const rest = segment.slice(5);
    const paramName = rest.charAt(0).toLowerCase() + rest.slice(1);
    return {
      kind: "param",
      filePart: `$${paramName}`,
      urlPart: `$${paramName}`,
      param: paramName,
    };
  }
  const kebab = segment
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
  return { kind: "static", filePart: kebab, urlPart: kebab, param: null };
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

/**
 * Validate statically that a non-root PureScript route module binds its own
 * generated `RouteHandle` rather than accidentally copy-pasting another route's handle.
 */
export function validateRouteHandleBinding(srcText, route) {
  if (route.isRoot) return;
  const defineRe =
    /\b(defineRoute|defineRouteWithSearch|defineStaticRoute|defineStaticRouteWithSearch|defineApiRoute)\s+(?:[A-Za-z0-9_]+\.)?([a-z][A-Za-z0-9_']*)/g;
  let match;
  while ((match = defineRe.exec(srcText)) !== null) {
    const fnName = match[1];
    const usedHandle = match[2];
    if (usedHandle !== route.handleName) {
      throw new Error(
        `[vite-plugin-purescript-start] Route handle mismatch in ${route.moduleName} (${route.absPath}): ` +
          `${fnName} was given handle "${usedHandle}", but this file corresponds to route "${route.routePath}" ` +
          `and must use handle "${route.handleName}".`
      );
    }
  }
}

/**
 * Scan `<pursSrcDir>/Routes/**\/*.purs` and return route descriptors.
 *
 * Sibling `*Search.purs` files (e.g. `Routes/IndexSearch.purs` exporting `type Search`)
 * are automatically paired with their matching route (`Routes/Index.purs`) so
 * `Generated.Routes` exposes the typed `Search` parameter without circular imports.
 */
export function scanPureScriptRoutes(pursSrcDir) {
  const routesRoot = path.join(pursSrcDir, "Routes");
  const files = walkPursFiles(routesRoot);

  // Collect sibling `*Search.purs` modules first
  const searchModulesByRouteKey = new Map();
  const routeFiles = [];

  for (const file of files) {
    const last = file.segments[file.segments.length - 1];
    if (last.endsWith("Search") && last.length > 6) {
      const srcText = fs.readFileSync(file.absPath, "utf8");
      if (/\b(type|newtype|data)\s+Search\b/.test(srcText)) {
        const baseSeg = last.slice(0, -6);
        const routeKey = [...file.segments.slice(0, -1), baseSeg].join(".");
        searchModulesByRouteKey.set(routeKey, `Routes.${file.segments.join(".")}`);
        continue;
      }
    }
    routeFiles.push(file);
  }

  const routes = [];

  for (const file of routeFiles) {
    const srcText = fs.readFileSync(file.absPath, "utf8");
    const routeKey = file.segments.join(".");
    const moduleName = `Routes.${routeKey}`;
    const isRoot = file.segments.length === 1 && file.segments[0] === "Root";
    const isApi =
      /\bapiRoute\s*(::|=)/.test(srcText) && !/\broute\s*(::|=)/.test(srcText);

    const parsed = file.segments.map(parseRouteSegment);
    const params = parsed.map((p) => p.param).filter(Boolean);
    const fileParts = parsed.map((p) => p.filePart);
    const urlParts = parsed.map((p) => p.urlPart).filter(Boolean);

    const routePath = isRoot ? "__root__" : "/" + urlParts.join("/");
    const tanstackRelFile = isRoot
      ? "__root.tsx"
      : `${fileParts.join("/")}.tsx`;

    const route = {
      moduleName,
      absPath: file.absPath,
      segments: file.segments,
      handleName: toCamelHandleName(file.segments),
      isRoot,
      isApi,
      routePath,
      tanstackRelFile,
      params,
      searchModule: searchModulesByRouteKey.get(routeKey) ?? null,
    };

    validateRouteHandleBinding(srcText, route);
    routes.push(route);
  }

  return routes;
}

/**
 * Generate PureScript `Generated.Routes` module with phantom-typed `RouteHandle` values.
 */
export function renderGeneratedRoutesPurs(routes) {
  const nonRoot = routes.filter((r) => !r.isRoot);
  const needsUnit = nonRoot.some((r) => !r.searchModule);
  const needsSearchHandle = nonRoot.some((r) => r.searchModule);
  const needsPlainHandle = nonRoot.some((r) => !r.searchModule);
  const lines = [
    "-- | AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT",
    "module Generated.Routes where",
    "",
  ];

  if (needsUnit) {
    lines.push("import Data.Unit (Unit)");
  }
  const routeImports = ["RouteHandle"];
  if (needsPlainHandle) routeImports.push("unsafeRouteHandle");
  if (needsSearchHandle) routeImports.push("unsafeRouteHandleWithSearch");
  lines.push(`import TanStack.Router.Route (${routeImports.join(", ")})`);

  const searchAlias = (handleName) =>
    `Search${handleName.charAt(0).toUpperCase()}${handleName.slice(1)}`;

  for (const r of nonRoot) {
    if (r.searchModule) {
      lines.push(`import ${r.searchModule} as ${searchAlias(r.handleName)}`);
    }
  }

  lines.push("");

  for (const r of nonRoot) {
    const paramsRow =
      r.params.length === 0
        ? "()"
        : `( ${r.params.map((p) => `${p} :: String`).join(", ")} )`;
    if (r.searchModule) {
      const alias = searchAlias(r.handleName);
      lines.push(`${r.handleName} :: RouteHandle "${r.routePath}" ${paramsRow} ${alias}.Search`);
      lines.push(`${r.handleName} = unsafeRouteHandleWithSearch "${r.routePath}" ${alias}.searchCodec`);
    } else {
      lines.push(`${r.handleName} :: RouteHandle "${r.routePath}" ${paramsRow} Unit`);
      lines.push(`${r.handleName} = unsafeRouteHandle "${r.routePath}"`);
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
 * Generate thin TanStack Router shim file pointing at the compiled PureScript ES module.
 */
export function renderTanStackRouteShim(route, shimAbsPath, pursOutputDir) {
  const moduleEntry = path.join(pursOutputDir, route.moduleName, "index.js");
  const importSpec = toPosixImport(path.dirname(shimAbsPath), moduleEntry);

  if (route.isRoot) {
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createRootRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";

function RouteComponent() {
  return React.createElement(__psRoute.component, null);
}

function NotFoundComponent() {
  return __psRoute.notFoundComponent
    ? React.createElement(__psRoute.notFoundComponent, null)
    : null;
}

export const Route = createRootRoute({
  component: RouteComponent,
  ...(__psRoute.head ? { head: () => __psRoute.head() } : {}),
  ...(__psRoute.notFoundComponent ? { notFoundComponent: NotFoundComponent } : {}),
  ...(__psRoute.errorComponent ? { errorComponent: (props) => React.createElement(__psRoute.errorComponent, props) } : {}),
});
`;
  }

  if (route.isApi) {
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import { createFileRoute } from "@tanstack/react-router";
import { apiRoute as __psApi } from "${importSpec}";

if (__psApi.routePath !== "${route.routePath}") {
  throw new Error(
    "Route handle mismatch in ${route.moduleName}: expected \\"${route.routePath}\\", got \\"" +
      String(__psApi.routePath) +
      "\\""
  );
}

const __handlers = {};
if (__psApi.get) {
  __handlers.GET = (ctx) => __psApi.get({ params: ctx.params ?? {} })();
}
if (__psApi.post) {
  __handlers.POST = (ctx) => __psApi.post({ params: ctx.params ?? {} })();
}
if (__psApi.put) {
  __handlers.PUT = (ctx) => __psApi.put({ params: ctx.params ?? {} })();
}
if (__psApi.delete) {
  __handlers.DELETE = (ctx) => __psApi.delete({ params: ctx.params ?? {} })();
}

export const Route = createFileRoute("${route.routePath}")({
  server: {
    handlers: __handlers,
  },
});
`;
  }

  return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { route as __psRoute } from "${importSpec}";

if (__psRoute.routePath !== "${route.routePath}") {
  throw new Error(
    "Route handle mismatch in ${route.moduleName}: expected \\"${route.routePath}\\", got \\"" +
      String(__psRoute.routePath) +
      "\\""
  );
}

function RouteComponent() {
  return React.createElement(__psRoute.component, null);
}

export const Route = createFileRoute("${route.routePath}")({
  component: RouteComponent,
  ...(__psRoute.validateSearch
    ? { validateSearch: (raw) => __psRoute.validateSearch(raw) }
    : {}),
  ...(__psRoute.beforeLoad
    ? {
        beforeLoad: (ctx) =>
          __psRoute.beforeLoad({
            params: ctx.params ?? {},
            search: ctx.search,
          })(),
      }
    : {}),
  ...(__psRoute.loader
    ? {
        loaderDeps: ({ search }) => ({ search }),
        loader: (ctx) =>
          __psRoute.loader({
            params: ctx.params ?? {},
            search: ctx.deps ? ctx.deps.search : undefined,
          })(),
      }
    : {}),
  ...(__psRoute.head ? { head: () => __psRoute.head() } : {}),
  ...(__psRoute.notFoundComponent
    ? { notFoundComponent: () => React.createElement(__psRoute.notFoundComponent, null) }
    : {}),
  ...(__psRoute.errorComponent
    ? { errorComponent: (props) => React.createElement(__psRoute.errorComponent, props) }
    : {}),
});
`;
}

function writeIfChanged(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, "utf8");
    if (existing === content) return false;
  }
  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

/**
 * Generate `.tanstack-purs/router.js` so apps do not need any hand-written `src/router.ts`.
 * If `<pursSrcDir>/Router.purs` exists, imports `routerOptions` from `output/Router/index.js`.
 */
export function renderGeneratedRouterJs({
  pursSrcDir,
  pursOutputDir,
  generatedRouterFile,
}) {
  const hasRouterPurs = fs.existsSync(path.join(pursSrcDir, "Router.purs"));
  if (hasRouterPurs) {
    const routerEntry = path.join(pursOutputDir, "Router", "index.js");
    const importSpec = toPosixImport(path.dirname(generatedRouterFile), routerEntry);
    return `// AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { routerOptions as __psRouterOpts } from "${importSpec}";

export function getRouter() {
  return createRouter({
    routeTree,
    defaultPreload: __psRouterOpts.defaultPreload,
    scrollRestoration: __psRouterOpts.scrollRestoration,
    ...(__psRouterOpts.defaultPreloadStaleTime != null
      ? { defaultPreloadStaleTime: __psRouterOpts.defaultPreloadStaleTime }
      : {}),
  });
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
 * Generate `Generated/Routes.purs`, `.tanstack-purs/router.js`, and
 * `.tanstack-purs/routes/**\/*.tsx` shims.
 */
export function syncPureScriptRoutes({
  pursSrcDir,
  pursOutputDir,
  shimRoutesDir,
  generatedPursFile = path.join(pursSrcDir, "Generated", "Routes.purs"),
  generatedRouterFile = path.join(path.dirname(shimRoutesDir), "router.js"),
}) {
  const routes = scanPureScriptRoutes(pursSrcDir);

  const pursContent = renderGeneratedRoutesPurs(routes);
  const pursChanged = writeIfChanged(generatedPursFile, pursContent);

  const routerContent = renderGeneratedRouterJs({
    pursSrcDir,
    pursOutputDir,
    generatedRouterFile,
  });
  writeIfChanged(generatedRouterFile, routerContent);

  const expectedShims = new Set();
  for (const r of routes) {
    const shimPath = path.join(shimRoutesDir, r.tanstackRelFile);
    expectedShims.add(shimPath);
    const shimContent = renderTanStackRouteShim(r, shimPath, pursOutputDir);
    writeIfChanged(shimPath, shimContent);
  }

  // Clean up stale shim files when a PureScript route is deleted/renamed
  if (fs.existsSync(shimRoutesDir)) {
    const prune = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          prune(full);
          if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
        } else if (!expectedShims.has(full)) {
          fs.unlinkSync(full);
        }
      }
    };
    prune(shimRoutesDir);
  }

  return { routes, pursChanged };
}
