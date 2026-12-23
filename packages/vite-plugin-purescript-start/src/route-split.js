import { parse } from "@babel/parser";
import MagicString from "magic-string";

const ROUTE_MODULE_RE = /TanStack\.Router\.Route\/index\.js$/;
const MIDDLEWARE_MODULE_RE = /TanStack\.Start\.Middleware\/index\.js$/;
const SERVER_FN_MODULE_RE = /TanStack\.Start\.ServerFn\/index\.js$/;

const SPLITTABLE_DEFINE_NAMES = new Set([
  "defineRoute",
  "defineClientOnlyRoute",
  "defineLayoutRoute",
  "defineParentRoute",
]);

const LAYOUT_DEFINE_NAMES = new Set([
  "defineLayoutRoute",
  "defineParentRoute",
]);

const SERVER_RPC_NAMES = new Set([
  "createServerFn",
  "createFormServerFn",
  "createRawServerFn",
  "createPublicGetFn",
]);

function unwrapCurriedCalls(node) {
  const args = [];
  let current = node;
  while (current && current.type === "CallExpression") {
    for (let i = current.arguments.length - 1; i >= 0; i--) {
      args.unshift(current.arguments[i]);
    }
    current = current.callee;
  }
  return { rootCallee: current, args };
}

function getMemberName(node) {
  if (!node || node.type !== "MemberExpression") return null;
  if (node.object.type !== "Identifier") return null;
  if (!node.computed && node.property.type === "Identifier") {
    return { obj: node.object.name, prop: node.property.name };
  }
  return null;
}

function unwrapZeroArgIife(node) {
  if (!node || node.type !== "CallExpression" || node.arguments.length !== 0) return node;
  const callee = node.callee;
  if (
    callee.type === "ArrowFunctionExpression" &&
    !callee.async &&
    callee.params.length === 0 &&
    callee.body.type !== "BlockStatement"
  ) {
    return callee.body;
  }
  if (
    (callee.type === "FunctionExpression" || callee.type === "ArrowFunctionExpression") &&
    !callee.async &&
    callee.params.length === 0 &&
    callee.body.type === "BlockStatement" &&
    callee.body.body.length === 1 &&
    callee.body.body[0].type === "ReturnStatement" &&
    callee.body.body[0].argument
  ) {
    return callee.body.body[0].argument;
  }
  return node;
}

function isIdentifierReference(node, parent) {
  if (!parent) return true;
  if (parent.type === "MemberExpression" && !parent.computed && parent.property === node) {
    return false;
  }
  if (parent.type === "ObjectProperty" && !parent.computed && parent.key === node && !parent.shorthand) {
    return false;
  }
  if (
    (parent.type === "FunctionDeclaration" ||
      parent.type === "FunctionExpression" ||
      parent.type === "ClassDeclaration" ||
      parent.type === "ClassExpression") &&
    parent.id === node
  ) {
    return false;
  }
  if (parent.type === "VariableDeclarator" && parent.id === node) {
    return false;
  }
  if (
    (parent.type === "LabeledStatement" ||
      parent.type === "BreakStatement" ||
      parent.type === "ContinueStatement") &&
    parent.label === node
  ) {
    return false;
  }
  if (
    parent.type === "ImportSpecifier" ||
    parent.type === "ImportDefaultSpecifier" ||
    parent.type === "ImportNamespaceSpecifier" ||
    parent.type === "ExportSpecifier"
  ) {
    return false;
  }
  return true;
}

function collectReferencedIds(rootNode, { excludeNodes = null } = {}) {
  const refs = new Set();
  if (!rootNode) return refs;
  const visit = (node, parent) => {
    if (!node || typeof node !== "object") return;
    if (excludeNodes?.has(node)) return;
    if (node.type === "Identifier") {
      if (isIdentifierReference(node, parent)) {
        refs.add(node.name);
      }
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "start" || key === "end") continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item.type === "string") visit(item, node);
        }
      } else if (val && typeof val.type === "string") {
        visit(val, node);
      }
    }
  };
  visit(rootNode, null);
  return refs;
}

function getPropertyKeyName(prop) {
  if (!prop || prop.type !== "ObjectProperty") return null;
  if (!prop.computed && prop.key.type === "Identifier") return prop.key.name;
  if (prop.key.type === "StringLiteral") return prop.key.value;
  return null;
}

function getStatementBindingName(stmt) {
  if (stmt.type === "VariableDeclaration" && stmt.declarations[0]?.id?.type === "Identifier") {
    return stmt.declarations[0].id.name;
  }
  if ((stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") && stmt.id) {
    return stmt.id.name;
  }
  if (stmt.type === "ExportNamedDeclaration" && stmt.declaration) {
    if (
      stmt.declaration.type === "VariableDeclaration" &&
      stmt.declaration.declarations[0]?.id?.type === "Identifier"
    ) {
      return stmt.declaration.declarations[0].id.name;
    }
    if (stmt.declaration.id) {
      return stmt.declaration.id.name;
    }
  }
  return null;
}

/**
 * Split a compiled PureScript single-file route module (`Routes.<Name>/index.js`)
 * into minimal modules for client production builds:
 *
 * - `part: "meta"` — route metadata (`beforeLoad`, `head`, `loaderDeps`, `serverMiddleware`,
 *   `validateSearch`, `pendingComponent`, timing, plus `loader` unless `splitLoader` is enabled)
 *   AND any bindings shared by 2+ parts (exported as `__psShared_<name>` so nothing is
 *   evaluated twice). UI-only code (`component` and optional `notFoundComponent`/`errorComponent`),
 *   server-only `headers`, and their exclusive imports are stripped.
 *
 * - `part: "view"` — lazy UI view (`component`, and optionally `notFoundComponent`/
 *   `errorComponent`), importing any shared bindings from `./index.js?purs-route=meta...`
 *   and stripping all metadata-only hooks, middleware, and imports.
 *
 * - `part: "loader"` — opt-in lazy route loader (when the app configures `"loader"` in
 *   TanStack Router's `codeSplittingOptions`), importing shared bindings from `meta` and
 *   keeping only loader-exclusive code and imports.
 *
 * Returns `null` if the module does not match a recognizable direct `define*Route`
 * configuration, allowing the caller to fall back cleanly to the unsplit module.
 */
export function splitPureScriptRouteModule(
  code,
  id,
  {
    part,
    splitNotFound = false,
    splitError = false,
    splitLoader = false,
    metaImportSpecifier,
  } = {}
) {
  if (part !== "meta" && part !== "view" && part !== "loader") return null;
  if (!code.includes("TanStack.Router.Route")) return null;

  let ast;
  try {
    ast = parse(code, { sourceType: "module", plugins: ["importMeta"] });
  } catch {
    return null;
  }

  let routeModNs = null;
  let mwModNs = null;
  let serverFnModNs = null;
  const importDecls = [];
  const importByLocal = new Map();
  const bindingNodes = new Map();
  let routeDeclStmt = null;
  let routeInitNode = null;

  for (const stmt of ast.program.body) {
    if (stmt.type === "ImportDeclaration") {
      importDecls.push(stmt);
      const src = stmt.source.value;
      for (const spec of stmt.specifiers) {
        if (spec.local?.type === "Identifier") {
          importByLocal.set(spec.local.name, stmt);
          if (spec.type === "ImportNamespaceSpecifier") {
            if (ROUTE_MODULE_RE.test(src)) routeModNs = spec.local.name;
            else if (MIDDLEWARE_MODULE_RE.test(src)) mwModNs = spec.local.name;
            else if (SERVER_FN_MODULE_RE.test(src)) serverFnModNs = spec.local.name;
          }
        }
      }
      continue;
    }

    if (stmt.type === "ExportNamedDeclaration") {
      if (stmt.declaration) {
        if (stmt.declaration.type === "VariableDeclaration") {
          if (stmt.declaration.declarations.length !== 1) return null;
          const d = stmt.declaration.declarations[0];
          if (d.id?.type !== "Identifier") return null;
          if (d.id.name === "route") {
            routeDeclStmt = stmt;
            routeInitNode = d.init;
          } else {
            bindingNodes.set(d.id.name, d.init);
          }
          continue;
        }
        if (
          (stmt.declaration.type === "FunctionDeclaration" ||
            stmt.declaration.type === "ClassDeclaration") &&
          stmt.declaration.id
        ) {
          bindingNodes.set(stmt.declaration.id.name, stmt.declaration);
          continue;
        }
        return null;
      }
      if (stmt.source) return null;
      continue;
    }

    if (stmt.type === "ExportAllDeclaration" || stmt.type === "ExportDefaultDeclaration") {
      return null;
    }

    if (stmt.type === "VariableDeclaration") {
      if (stmt.declarations.length !== 1) return null;
      const d = stmt.declarations[0];
      if (d.id?.type !== "Identifier") return null;
      if (d.id.name === "route") {
        routeDeclStmt = stmt;
        routeInitNode = d.init;
      } else {
        bindingNodes.set(d.id.name, d.init);
      }
      continue;
    }

    if (
      (stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") &&
      stmt.id
    ) {
      bindingNodes.set(stmt.id.name, stmt);
      continue;
    }

    // Unknown top-level executable statement (e.g. ExpressionStatement): bail out safely.
    return null;
  }

  if (!routeModNs || !routeDeclStmt || !routeInitNode) return null;

  // Detect hoisted partial applications of `define*Route` and `create*ServerFn`.
  const hoistedDefinePartials = new Map();
  const localCopyPartials = new Set();

  for (const [name, initNode] of bindingNodes.entries()) {
    if (!initNode || initNode.type !== "CallExpression") continue;
    const { rootCallee, args } = unwrapCurriedCalls(initNode);
    const lastArg = args[args.length - 1];
    if (lastArg?.type === "ObjectExpression") continue;
    const member = getMemberName(rootCallee);

    if (member && member.obj === routeModNs && SPLITTABLE_DEFINE_NAMES.has(member.prop)) {
      hoistedDefinePartials.set(name, member.prop);
    } else if (rootCallee.type === "Identifier" && hoistedDefinePartials.has(rootCallee.name)) {
      hoistedDefinePartials.set(name, hoistedDefinePartials.get(rootCallee.name));
    }

    if (serverFnModNs && member && member.obj === serverFnModNs && SERVER_RPC_NAMES.has(member.prop)) {
      localCopyPartials.add(name);
    } else if (rootCallee.type === "Identifier" && localCopyPartials.has(rootCallee.name)) {
      localCopyPartials.add(name);
    }
  }

  // Unwrap optional zero-arg IIFE and optional outer `withServerMiddleware` wrapper(s).
  const unwrappedRoot = unwrapZeroArgIife(routeInitNode);
  let defineCallNode = unwrappedRoot;
  while (defineCallNode && defineCallNode.type === "CallExpression") {
    const { rootCallee, args } = unwrapCurriedCalls(defineCallNode);
    const member = getMemberName(rootCallee);
    if (
      mwModNs &&
      member &&
      member.obj === mwModNs &&
      (member.prop === "withServerMiddleware" || member.prop === "withServerMiddleware_") &&
      args.length >= 2
    ) {
      defineCallNode = unwrapZeroArgIife(args[args.length - 1]);
      continue;
    }
    break;
  }

  if (!defineCallNode || defineCallNode.type !== "CallExpression") return null;

  const { rootCallee, args } = unwrapCurriedCalls(defineCallNode);
  let defineFnName = null;
  const member = getMemberName(rootCallee);
  if (member && member.obj === routeModNs && SPLITTABLE_DEFINE_NAMES.has(member.prop)) {
    defineFnName = member.prop;
  } else if (rootCallee.type === "Identifier" && hoistedDefinePartials.has(rootCallee.name)) {
    defineFnName = hoistedDefinePartials.get(rootCallee.name);
  }
  if (!defineFnName) return null;

  const cfgObj = args[args.length - 1];
  if (!cfgObj || cfgObj.type !== "ObjectExpression") return null;

  const splitViewKeys = new Set(["component"]);
  if (splitNotFound) splitViewKeys.add("notFoundComponent");
  if (splitError) splitViewKeys.add("errorComponent");

  const viewPropNodes = new Map();
  let loaderPropNode = null;
  let headersPropNode = null;
  for (const prop of cfgObj.properties) {
    if (prop.type === "SpreadElement") continue;
    const key = getPropertyKeyName(prop);
    if (!key) return null;
    if (splitViewKeys.has(key)) {
      viewPropNodes.set(key, prop);
    } else if (key === "loader") {
      loaderPropNode = prop;
    } else if (key === "headers") {
      headersPropNode = prop;
    }
  }

  if (!viewPropNodes.has("component")) return null;
  const activeSplitLoader = splitLoader && Boolean(loaderPropNode);
  if (part === "loader" && !activeSplitLoader) return null;

  const defaultRouteProp = LAYOUT_DEFINE_NAMES.has(defineFnName) ? "defaultLayoutRoute" : "defaultRoute";

  // Build rewritten `meta` route expression:
  // strips view properties, server-only `headers`, and (when `splitLoader`) `loader`.
  const metaMs = new MagicString(code);
  const excludedForMeta = new Set();
  for (const [key, prop] of viewPropNodes.entries()) {
    excludedForMeta.add(prop);
    if (key === "component") {
      metaMs.overwrite(prop.start, prop.end, "component: () => () => null");
    } else {
      metaMs.overwrite(prop.start, prop.end, `${key}: ${routeModNs}.${defaultRouteProp}.${key}`);
    }
  }
  if (headersPropNode) {
    excludedForMeta.add(headersPropNode);
    metaMs.overwrite(
      headersPropNode.start,
      headersPropNode.end,
      `headers: ${routeModNs}.${defaultRouteProp}.headers`
    );
  }
  if (activeSplitLoader && loaderPropNode) {
    excludedForMeta.add(loaderPropNode);
    metaMs.overwrite(
      loaderPropNode.start,
      loaderPropNode.end,
      `loader: ${routeModNs}.${defaultRouteProp}.loader`
    );
  }
  const metaRouteInitSrc = metaMs.slice(routeInitNode.start, routeInitNode.end);

  // Build rewritten `view` route expression.
  const viewCfgEntries = [`...${routeModNs}.${defaultRouteProp}`];
  for (const key of ["component", "notFoundComponent", "errorComponent"]) {
    const prop = viewPropNodes.get(key);
    if (!prop) continue;
    viewCfgEntries.push(`${key}: ${code.slice(prop.value.start, prop.value.end)}`);
  }
  const viewMs = new MagicString(code);
  viewMs.overwrite(cfgObj.start, cfgObj.end, `{\n  ${viewCfgEntries.join(",\n  ")}\n}`);
  const viewRouteInitSrc = viewMs.slice(defineCallNode.start, defineCallNode.end);

  // Build rewritten `loader` route expression (only when `activeSplitLoader`).
  let loaderRouteInitSrc = null;
  if (activeSplitLoader && loaderPropNode) {
    const loaderMs = new MagicString(code);
    loaderMs.overwrite(
      cfgObj.start,
      cfgObj.end,
      `{\n  ...${routeModNs}.${defaultRouteProp},\n  component: () => () => null,\n  loader: ${code.slice(loaderPropNode.value.start, loaderPropNode.value.end)}\n}`
    );
    loaderRouteInitSrc = loaderMs.slice(defineCallNode.start, defineCallNode.end);
  }

  // Compute exact transitive reachability for each active part.
  const directMetaRefs = collectReferencedIds(routeInitNode, { excludeNodes: excludedForMeta });
  directMetaRefs.add(routeModNs);

  const directViewRefs = collectReferencedIds(defineCallNode, { excludeNodes: new Set([cfgObj]) });
  directViewRefs.add(routeModNs);
  for (const prop of viewPropNodes.values()) {
    for (const ref of collectReferencedIds(prop.value)) directViewRefs.add(ref);
  }

  let directLoaderRefs = null;
  if (activeSplitLoader && loaderPropNode) {
    directLoaderRefs = collectReferencedIds(defineCallNode, { excludeNodes: new Set([cfgObj]) });
    directLoaderRefs.add(routeModNs);
    for (const ref of collectReferencedIds(loaderPropNode.value)) directLoaderRefs.add(ref);
  }

  const expandReachable = (directRefs) => {
    const bindings = new Set();
    const imports = new Set();
    const queue = [];

    const mark = (name) => {
      if (bindingNodes.has(name)) {
        if (!bindings.has(name)) {
          bindings.add(name);
          queue.push(name);
        }
      } else if (importByLocal.has(name)) {
        imports.add(name);
      }
    };

    for (const ref of directRefs) mark(ref);
    while (queue.length > 0) {
      const name = queue.pop();
      for (const ref of collectReferencedIds(bindingNodes.get(name))) {
        mark(ref);
      }
    }
    return { bindings, imports };
  };

  const metaReach = expandReachable(directMetaRefs);
  const viewReach = expandReachable(directViewRefs);
  const loaderReach = directLoaderRefs ? expandReachable(directLoaderRefs) : null;

  // Any binding reachable from 2+ parts (excluding local-copy createServerFn partials)
  // lives in `meta` and is exported as `__psShared_<name>` so nothing evaluates twice.
  const partCount = new Map();
  for (const reach of [metaReach, viewReach, loaderReach]) {
    if (!reach) continue;
    for (const name of reach.bindings) {
      if (localCopyPartials.has(name)) continue;
      partCount.set(name, (partCount.get(name) ?? 0) + 1);
    }
  }
  const sharedBindings = new Set();
  for (const [name, count] of partCount.entries()) {
    if (count >= 2) sharedBindings.add(name);
  }

  // Ensure `meta` also includes transitive dependencies of any `view`+`loader`-only shared bindings.
  const metaFullReach =
    sharedBindings.size > 0
      ? expandReachable(new Set([...directMetaRefs, ...sharedBindings]))
      : metaReach;

  const computeExclusivePart = (directRefs) => {
    const ownBindings = new Set();
    const ownImports = new Set();
    const usedShared = new Set();
    const queue = [];
    let referencesRouteSelf = false;

    const mark = (name) => {
      if (name === "route") {
        referencesRouteSelf = true;
        return;
      }
      if (sharedBindings.has(name)) {
        usedShared.add(name);
        return;
      }
      if (bindingNodes.has(name)) {
        if (!ownBindings.has(name)) {
          ownBindings.add(name);
          queue.push(name);
        }
      } else if (importByLocal.has(name)) {
        ownImports.add(name);
      }
    };
    for (const ref of directRefs) mark(ref);
    while (queue.length > 0) {
      const name = queue.pop();
      for (const ref of collectReferencedIds(bindingNodes.get(name))) {
        mark(ref);
      }
    }
    return { ownBindings, ownImports, usedShared, referencesRouteSelf };
  };

  const formatStmtWithoutExport = (stmt) => {
    if (stmt.type === "ExportNamedDeclaration" && stmt.declaration) {
      return code.slice(stmt.declaration.start, stmt.declaration.end);
    }
    return code.slice(stmt.start, stmt.end);
  };

  const emitImports = (neededLocalImports) => {
    const lines = [];
    for (const stmt of importDecls) {
      const keptSpecs = stmt.specifiers.filter(
        (spec) => spec.local?.type === "Identifier" && neededLocalImports.has(spec.local.name)
      );
      if (keptSpecs.length === 0) continue;
      if (keptSpecs.length === stmt.specifiers.length) {
        lines.push(code.slice(stmt.start, stmt.end));
        continue;
      }
      const parts = [];
      const named = [];
      for (const spec of keptSpecs) {
        if (spec.type === "ImportDefaultSpecifier") {
          parts.push(spec.local.name);
        } else if (spec.type === "ImportNamespaceSpecifier") {
          parts.push(`* as ${spec.local.name}`);
        } else if (spec.type === "ImportSpecifier") {
          const importedName =
            spec.imported.type === "Identifier" ? spec.imported.name : JSON.stringify(spec.imported.value);
          named.push(importedName === spec.local.name ? importedName : `${importedName} as ${spec.local.name}`);
        }
      }
      if (named.length > 0) parts.push(`{ ${named.join(", ")} }`);
      lines.push(`import ${parts.join(", ")} from ${JSON.stringify(stmt.source.value)};`);
    }
    return lines;
  };

  const buildMetaQuerySpecifier = () => {
    if (metaImportSpecifier) return metaImportSpecifier;
    const splitFlags = [splitNotFound && "nf", splitError && "err", activeSplitLoader && "loader"]
      .filter(Boolean)
      .join(",");
    return `./index.js?purs-route=meta${splitFlags ? `&split=${splitFlags}` : ""}`;
  };

  if (part === "meta") {
    const out = [];
    out.push(...emitImports(metaFullReach.imports));
    for (const stmt of ast.program.body) {
      if (stmt === routeDeclStmt) {
        out.push(`const route = /* #__PURE__ */ ${metaRouteInitSrc};`);
        continue;
      }
      const stmtBindingName = getStatementBindingName(stmt);
      if (stmtBindingName && metaFullReach.bindings.has(stmtBindingName)) {
        out.push(formatStmtWithoutExport(stmt));
      }
    }
    const exports = ["route"];
    for (const name of [...sharedBindings].sort()) {
      exports.push(`${name} as __psShared_${name}`);
    }
    out.push(`export { ${exports.join(", ")} };`);
    return { code: out.join("\n") + "\n", map: null };
  }

  const targetRefs = part === "view" ? directViewRefs : directLoaderRefs;
  const targetInitSrc = part === "view" ? viewRouteInitSrc : loaderRouteInitSrc;
  const exportLocal = part === "view" ? "__psView" : "__psLoader";
  const exportName = part === "view" ? "view" : "loader";

  const exclusive = computeExclusivePart(targetRefs);
  if (exclusive.referencesRouteSelf) return null;

  const out = [];
  if (exclusive.usedShared.size > 0) {
    const sharedSpecs = [...exclusive.usedShared]
      .sort()
      .map((name) => `__psShared_${name} as ${name}`);
    out.push(`import { ${sharedSpecs.join(", ")} } from ${JSON.stringify(buildMetaQuerySpecifier())};`);
  }
  out.push(...emitImports(exclusive.ownImports));
  for (const stmt of ast.program.body) {
    if (stmt === routeDeclStmt) {
      out.push(`const ${exportLocal} = /* #__PURE__ */ ${targetInitSrc};`);
      continue;
    }
    const stmtBindingName = getStatementBindingName(stmt);
    if (stmtBindingName && exclusive.ownBindings.has(stmtBindingName)) {
      out.push(formatStmtWithoutExport(stmt));
    }
  }
  out.push(`export { ${exportLocal} as ${exportName} };`);
  return { code: out.join("\n") + "\n", map: null };
}
