import fs from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";
import MagicString from "magic-string";

const SERVER_FN_MODULE_RE = /TanStack\.Start\.ServerFn\/index\.js$/;
const MIDDLEWARE_MODULE_RE = /TanStack\.Start\.Middleware\/index\.js$/;
const SERVER_ONLY_IMPORT_RE =
  /^node:|(?:^|\/)[^/]+\.server\.[^/]+$|\/(?:Server(?:\.[\w']+)*|[\w.']+\.Server)\/(?:index|foreign[^/]*)\.js$/;

const SERVER_RPC_NAMES = new Set([
  "createServerFn",
  "createFormServerFn",
  "createRawServerFn",
  "createPublicGetFn",
]);

const SERVER_FN_NAMES = new Set([
  ...SERVER_RPC_NAMES,
  "createServerOnlyFn",
  "createClientOnlyFn",
  "createIsomorphicFn",
]);

const MIDDLEWARE_NAMES = new Set([
  "createFunctionMiddleware",
  "createRequestMiddleware",
]);

/**
 * Unwrap curried PureScript call chains `f(a)(b)(c)` into `{ rootCallee, args }`.
 */
function unwrapCurriedCalls(node) {
  const args = [];
  let current = node;
  while (current && current.type === "CallExpression") {
    if (current.arguments.length === 1) {
      args.unshift(current.arguments[0]);
    } else {
      for (let i = current.arguments.length - 1; i >= 0; i--) {
        args.unshift(current.arguments[i]);
      }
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

function detectHttpMethod(args, code) {
  // Only inspect the `IsHttpMethod` dictionary (first arg) and the method value (last arg before
  // the options record) so a `Wire` dictionary or module named `POST`/`GET` cannot misclassify it.
  const candidates = args.length <= 2 ? args : [args[0], args[args.length - 1]];
  for (const arg of candidates) {
    const src = code.slice(arg.start, arg.end);
    if (/\bPOST\b|isHttpMethodPOST/.test(src)) return "POST";
    if (/\bGET\b|isHttpMethodGET/.test(src)) return "GET";
  }
  return null;
}

function extractObjectProperties(node, code) {
  if (!node || node.type !== "ObjectExpression") return null;
  const props = {};
  const propNodes = {};
  for (const p of node.properties) {
    if (p.type !== "ObjectProperty") return null;
    const key =
      p.key.type === "Identifier"
        ? p.key.name
        : p.key.type === "StringLiteral"
          ? p.key.value
          : null;
    if (!key) return null;
    props[key] = code.slice(p.value.start, p.value.end);
    propNodes[key] = p.value;
  }
  return { props, propNodes };
}

function walkAst(node, visit, ancestors = []) {
  if (!node || typeof node !== "object") return;
  const shouldDescend = visit(node, ancestors);
  if (shouldDescend === false) return;
  const nextAncestors = [...ancestors, node];
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const val = node[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item.type === "string") {
          walkAst(item, visit, nextAncestors);
        }
      }
    } else if (val && typeof val.type === "string") {
      walkAst(val, visit, nextAncestors);
    }
  }
}

/**
 * PureScript may wrap calls in a zero-arg IIFE `(function () { return <expr>; })()`.
 * Lift the replacement span to the outer IIFE and return its parent AST node so we
 * can verify `createServerFn` is bound directly to a `VariableDeclarator`.
 */
function getReplacementSpan(node, ancestors) {
  const n = ancestors.length;
  // purs-backend-es emits a concise arrow IIFE instead of a function block.
  const arrow = ancestors[n - 1];
  const invocation = ancestors[n - 2];
  if (
    arrow?.type === "ArrowFunctionExpression" &&
    !arrow.async &&
    arrow.params.length === 0 &&
    arrow.body === node &&
    invocation?.type === "CallExpression" &&
    invocation.callee === arrow &&
    invocation.arguments.length === 0
  ) {
    return {
      start: invocation.start,
      end: invocation.end,
      spanNode: invocation,
      outerParent: ancestors[n - 3],
      outerAncestors: ancestors.slice(0, n - 2),
    };
  }
  if (n >= 4) {
    const ret = ancestors[n - 1];
    const block = ancestors[n - 2];
    const fn = ancestors[n - 3];
    const call = ancestors[n - 4];
    if (
      ret.type === "ReturnStatement" &&
      ret.argument === node &&
      block.type === "BlockStatement" &&
      block.body.length === 1 &&
      fn.type === "FunctionExpression" &&
      fn.params.length === 0 &&
      call.type === "CallExpression" &&
      call.callee === fn &&
      call.arguments.length === 0
    ) {
      return {
        start: call.start,
        end: call.end,
        spanNode: call,
        outerParent: n >= 5 ? ancestors[n - 5] : null,
        outerAncestors: ancestors.slice(0, n - 4),
      };
    }
  }
  return {
    start: node.start,
    end: node.end,
    spanNode: node,
    outerParent: n >= 1 ? ancestors[n - 1] : null,
    outerAncestors: ancestors,
  };
}

function addPureScriptExportVariants(set, name) {
  set.add(name);
  if (name.includes("'")) {
    set.add(name.replace(/'/g, "$p"));
  }
}

function loadPureScriptExports(id, coreFnDir, explicitExports) {
  if (explicitExports != null) {
    const out = new Set();
    for (const name of explicitExports) addPureScriptExportVariants(out, name);
    return out;
  }
  if (!id || typeof id !== "string") return null;
  const dir = path.dirname(id);
  const moduleDirName = path.basename(dir);
  if (!moduleDirName || moduleDirName === "." || moduleDirName === path.sep) return null;

  const candidates = [];
  if (coreFnDir) candidates.push(path.join(coreFnDir, moduleDirName, "corefn.json"));
  candidates.push(path.join(dir, "corefn.json"));
  candidates.push(path.join(path.dirname(path.dirname(dir)), "output", moduleDirName, "corefn.json"));

  const seen = new Set();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    try {
      if (!fs.existsSync(resolved)) continue;
      const parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
      if (Array.isArray(parsed.moduleName) && parsed.moduleName.join(".") !== moduleDirName) {
        continue;
      }
      const out = new Set();
      for (const name of parsed.exports ?? []) {
        if (typeof name === "string") addPureScriptExportVariants(out, name);
      }
      for (const names of Object.values(parsed.reExports ?? {})) {
        if (!Array.isArray(names)) continue;
        for (const name of names) {
          if (typeof name === "string") addPureScriptExportVariants(out, name);
        }
      }
      return out;
    } catch {
      // Ignore malformed/transient corefn.json and fall back cleanly
    }
  }
  return null;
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

function collectReferencedIds(rootNode, { clientSurvivingOverride = null, excludeNodes = null } = {}) {
  const refs = new Set();
  if (!rootNode) return refs;
  const visit = (node, parent) => {
    if (!node || typeof node !== "object") return;
    if (excludeNodes?.has(node)) return;
    if (clientSurvivingOverride?.has(node)) {
      for (const surviving of clientSurvivingOverride.get(node)) {
        visit(surviving, node);
      }
      return;
    }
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

/**
 * Prune dead `export { ... }` specifiers emitted by `purs-backend-es` in client builds.
 *
 * `purs-backend-es` exports every top-level `const` binding in a module for cross-module
 * inlining — including hoisted polymorphic dictionary applications such as
 * `const getDatabase = Server$dDatabase.getDatabase(monadServerPublicServerM)` and private
 * server helpers. Because those bindings stay referenced by `export { ... }`, TanStack
 * Start's client dead-code elimination cannot remove them or their `Server.*` imports after
 * stripping `.handler(...)` / `.server(...)`, which trips client import protection.
 *
 * When `corefn.json` is available, we keep every real PureScript export and every binding
 * reachable from client-live roots (skipping stripped server-only subtrees). When
 * `corefn.json` is absent, we fall back to pruning only bindings that are exclusively
 * referenced inside stripped server-only subtrees AND depend on server-only imports.
 */
function pruneClientServerOnlyExports({
  ast,
  ms,
  id,
  coreFnDir,
  pureScriptExports,
  hoistedDeclNodes,
  clientSurvivingOverride,
  transformedBindingNames,
}) {
  const exportSpecifierStmts = ast.program.body.filter(
    (stmt) =>
      stmt.type === "ExportNamedDeclaration" &&
      !stmt.declaration &&
      !stmt.source &&
      Array.isArray(stmt.specifiers) &&
      stmt.specifiers.length > 0
  );
  if (exportSpecifierStmts.length === 0) return;

  const serverOnlyImports = new Set();
  const bindingInitMap = new Map();
  const inlineExportNames = new Set();
  const otherLiveStmts = [];

  for (const stmt of ast.program.body) {
    if (hoistedDeclNodes.has(stmt)) continue;
    if (stmt.type === "ImportDeclaration") {
      if (SERVER_ONLY_IMPORT_RE.test(stmt.source.value)) {
        for (const s of stmt.specifiers) {
          if (s.local?.type === "Identifier") serverOnlyImports.add(s.local.name);
        }
      }
      continue;
    }
    if (stmt.type === "VariableDeclaration") {
      let hasPattern = false;
      for (const d of stmt.declarations) {
        if (d.id?.type === "Identifier") {
          bindingInitMap.set(d.id.name, d.init);
        } else {
          hasPattern = true;
        }
      }
      if (hasPattern) otherLiveStmts.push(stmt);
      continue;
    }
    if ((stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") && stmt.id) {
      bindingInitMap.set(stmt.id.name, stmt);
      continue;
    }
    if (stmt.type === "ExportNamedDeclaration") {
      if (stmt.declaration) {
        if (stmt.declaration.type === "VariableDeclaration") {
          for (const d of stmt.declaration.declarations) {
            if (d.id?.type === "Identifier") {
              bindingInitMap.set(d.id.name, d.init);
              inlineExportNames.add(d.id.name);
            } else {
              otherLiveStmts.push(stmt.declaration);
            }
          }
        } else if (
          (stmt.declaration.type === "FunctionDeclaration" ||
            stmt.declaration.type === "ClassDeclaration") &&
          stmt.declaration.id
        ) {
          bindingInitMap.set(stmt.declaration.id.name, stmt.declaration);
          inlineExportNames.add(stmt.declaration.id.name);
        }
      }
      continue;
    }
    if (stmt.type === "ExportAllDeclaration") continue;
    otherLiveStmts.push(stmt);
  }

  const pursExports = loadPureScriptExports(id, coreFnDir, pureScriptExports);

  const expandLive = (initial) => {
    const live = new Set();
    const queue = [];
    const enqueue = (name) => {
      if (!live.has(name) && bindingInitMap.has(name)) {
        live.add(name);
        queue.push(name);
      }
    };
    for (const name of initial) enqueue(name);
    for (const stmt of otherLiveStmts) {
      for (const ref of collectReferencedIds(stmt, { clientSurvivingOverride })) {
        enqueue(ref);
      }
    }
    while (queue.length > 0) {
      const name = queue.pop();
      const initNode = bindingInitMap.get(name);
      for (const ref of collectReferencedIds(initNode, { clientSurvivingOverride })) {
        enqueue(ref);
      }
    }
    return live;
  };

  let shouldPruneSpecifier;

  if (pursExports !== null) {
    const initialLive = new Set([...transformedBindingNames, ...inlineExportNames]);
    for (const stmt of exportSpecifierStmts) {
      for (const spec of stmt.specifiers) {
        if (pursExports.has(spec.exported.name) || pursExports.has(spec.local.name)) {
          initialLive.add(spec.local.name);
        }
      }
    }
    const clientLive = expandLive(initialLive);
    shouldPruneSpecifier = (spec) => {
      if (pursExports.has(spec.exported.name) || pursExports.has(spec.local.name)) return false;
      if (clientLive.has(spec.local.name)) return false;
      return bindingInitMap.has(spec.local.name);
    };
  } else {
    // Fallback without corefn.json: prune only bindings exclusively referenced inside
    // stripped server-only subtrees AND depending (directly or transitively) on a server-only import.
    const referencedInServerOnly = new Set();
    const serverQueue = [];
    const enqueueServer = (name) => {
      if (!referencedInServerOnly.has(name) && bindingInitMap.has(name)) {
        referencedInServerOnly.add(name);
        serverQueue.push(name);
      }
    };
    for (const [spanNode, survivingNodes] of clientSurvivingOverride.entries()) {
      const excludeNodes = new Set(survivingNodes);
      for (const ref of collectReferencedIds(spanNode, { excludeNodes })) {
        enqueueServer(ref);
      }
    }
    while (serverQueue.length > 0) {
      const name = serverQueue.pop();
      for (const ref of collectReferencedIds(bindingInitMap.get(name))) {
        enqueueServer(ref);
      }
    }

    const initialNonServer = new Set([...transformedBindingNames, ...inlineExportNames]);
    for (const name of bindingInitMap.keys()) {
      if (!referencedInServerOnly.has(name)) initialNonServer.add(name);
    }
    const nonServerLive = expandLive(initialNonServer);

    const serverOnlyExclusive = new Set();
    for (const name of referencedInServerOnly) {
      if (!nonServerLive.has(name)) serverOnlyExclusive.add(name);
    }

    const refsByExclusive = new Map();
    const dependsOnServerImport = new Set();
    for (const name of serverOnlyExclusive) {
      const refs = collectReferencedIds(bindingInitMap.get(name));
      refsByExclusive.set(name, refs);
      for (const ref of refs) {
        if (serverOnlyImports.has(ref)) {
          dependsOnServerImport.add(name);
          break;
        }
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const name of serverOnlyExclusive) {
        if (dependsOnServerImport.has(name)) continue;
        for (const ref of refsByExclusive.get(name)) {
          if (dependsOnServerImport.has(ref)) {
            dependsOnServerImport.add(name);
            changed = true;
            break;
          }
        }
      }
    }

    shouldPruneSpecifier = (spec) =>
      serverOnlyExclusive.has(spec.local.name) && dependsOnServerImport.has(spec.local.name);
  }

  for (const stmt of exportSpecifierStmts) {
    const kept = stmt.specifiers.filter((spec) => !shouldPruneSpecifier(spec));
    if (kept.length === stmt.specifiers.length) continue;
    const formatted = kept.map((s) =>
      s.local.name === s.exported.name ? s.local.name : `${s.local.name} as ${s.exported.name}`
    );
    ms.overwrite(stmt.start, stmt.end, kept.length === 0 ? "export {};" : `export { ${formatted.join(", ")} };`);
  }
}

function failTransform(id, node, reason) {
  const line = node?.loc?.start?.line ?? "?";
  throw new Error(
    `[vite-plugin-purescript-start] Cannot safely split server/client code in ${id}:${line}: ${reason}`
  );
}

/**
 * Rewrite compiled PureScript ES module calls to `TanStack.Start.ServerFn` and
 * `TanStack.Start.Middleware` into canonical `@tanstack/react-start` AST chains
 * BEFORE `@tanstack/start-plugin-core` runs.
 *
 * Handles PureScript's compiler-generated top-level dictionary partial applications
 * (e.g. `var createServerFn = TanStack_Start_ServerFn.createServerFn(isHttpMethodGET)`),
 * while failing loudly on any user aliasing, non-literal spec variable, or unrewritten
 * primitive reference so server code can never silently leak into client bundles.
 */
const ANY_PRIMITIVE_RE =
  /\b(?:createServerFn|createFormServerFn|createRawServerFn|createPublicGetFn|createServerOnlyFn|createClientOnlyFn|createIsomorphicFn|createFunctionMiddleware|createRequestMiddleware)\b/;

export function transformPureScriptStart(code, id, options = {}) {
  const { isClient = false, coreFnDir, pureScriptExports } = options;
  if (
    !code.includes("TanStack.Start.ServerFn") &&
    !code.includes("TanStack.Start.Middleware")
  ) {
    return null;
  }
  if (!ANY_PRIMITIVE_RE.test(code)) {
    return null;
  }

  // Never transform the library's own implementation modules or re-export barrels
  if (
    SERVER_FN_MODULE_RE.test(id) ||
    MIDDLEWARE_MODULE_RE.test(id) ||
    /TanStack\.Start\/index\.js$/.test(id)
  ) {
    return null;
  }

  const ast = parse(code, {
    sourceType: "module",
    plugins: ["importMeta"],
  });

  let serverFnNs = null;
  let middlewareNs = null;
  let serverFnImportSpec = null;
  let middlewareImportSpec = null;

  for (const stmt of ast.program.body) {
    if (stmt.type === "ImportDeclaration") {
      const src = stmt.source.value;
      if (SERVER_FN_MODULE_RE.test(src)) {
        const ns = stmt.specifiers.find((s) => s.type === "ImportNamespaceSpecifier");
        if (ns) {
          serverFnNs = ns.local.name;
          serverFnImportSpec = src;
        }
      } else if (MIDDLEWARE_MODULE_RE.test(src)) {
        const ns = stmt.specifiers.find((s) => s.type === "ImportNamespaceSpecifier");
        if (ns) {
          middlewareNs = ns.local.name;
          middlewareImportSpec = src;
        }
      }
    }
  }

  if (!serverFnNs && !middlewareNs) return null;

  // Collect exported local identifiers so we never treat an exported alias as a compiler partial
  const exportedNames = new Set();
  for (const stmt of ast.program.body) {
    if (stmt.type === "ExportNamedDeclaration") {
      if (stmt.declaration?.type === "VariableDeclaration") {
        for (const d of stmt.declaration.declarations) {
          if (d.id?.type === "Identifier") exportedNames.add(d.id.name);
        }
      }
      for (const s of stmt.specifiers || []) {
        if (s.local?.type === "Identifier") exportedNames.add(s.local.name);
      }
    }
  }

  // Pass 0: Recognize PureScript's compiler-generated top-level partial applications
  // (e.g. `var createServerFn = TanStack_Start_ServerFn.createServerFn(isHttpMethodGET);`
  //  or chained `var createServerFn1 = createServerFn(wireString);`)
  const hoistedPartials = new Map();
  const hoistedDeclNodes = new Set();
  const handledCalleeNodes = new Set();
  const handledIdentNodes = new Set();

  for (const stmt of ast.program.body) {
    if (stmt.type !== "VariableDeclaration" || stmt.declarations.length !== 1) continue;
    const decl = stmt.declarations[0];
    if (decl.id?.type !== "Identifier" || !decl.init || decl.init.type !== "CallExpression") {
      continue;
    }
    const localName = decl.id.name;
    if (exportedNames.has(localName)) continue;

    const { rootCallee, args } = unwrapCurriedCalls(decl.init);

    // Last argument must NOT be an object literal (if it is, this is a full call, not a partial)
    const lastArg = args[args.length - 1];
    if (lastArg?.type === "ObjectExpression") continue;

    let resolvedFn = null;
    let boundArgs = null;

    const member = getMemberName(rootCallee);
    if (member && serverFnNs && member.obj === serverFnNs && SERVER_RPC_NAMES.has(member.prop)) {
      resolvedFn = member.prop;
      boundArgs = args;
    } else if (rootCallee.type === "Identifier" && hoistedPartials.has(rootCallee.name)) {
      const parentPartial = hoistedPartials.get(rootCallee.name);
      parentPartial.usedCount += 1;
      resolvedFn = parentPartial.fnName;
      boundArgs = [...parentPartial.boundArgs, ...args];
      handledIdentNodes.add(rootCallee);
    }

    if (resolvedFn) {
      hoistedPartials.set(localName, {
        fnName: resolvedFn,
        boundArgs,
        stmtNode: stmt,
        declIdNode: decl.id,
        usedCount: 0,
      });
      hoistedDeclNodes.add(stmt);
      if (member) handledCalleeNodes.add(rootCallee);
      handledIdentNodes.add(decl.id);
    }
  }

  const ms = new MagicString(code);
  const neededStartImports = new Set();
  const clientSurvivingOverride = new Map();
  const transformedBindingNames = new Set();
  let needsAffBridge = false;
  let needsServerBridge = false;
  let transformed = false;

  const recordTopLevelBinding = (span) => {
    const anc = span.outerAncestors || [];
    const declarator = anc[anc.length - 1];
    const declaration = anc[anc.length - 2];
    const container = anc[anc.length - 3];
    if (
      declarator?.type === "VariableDeclarator" &&
      declarator.id?.type === "Identifier" &&
      declaration?.type === "VariableDeclaration" &&
      (container?.type === "Program" ||
        (container?.type === "ExportNamedDeclaration" && anc[anc.length - 4]?.type === "Program"))
    ) {
      transformedBindingNames.add(declarator.id.name);
    }
  };

  const assertTopLevelVar = (fnName, node, span) => {
    const anc = span.outerAncestors || [];
    const declarator = anc[anc.length - 1];
    const declaration = anc[anc.length - 2];
    const container = anc[anc.length - 3];
    const isTopLevel =
      declarator?.type === "VariableDeclarator" &&
      declaration?.type === "VariableDeclaration" &&
      (container?.type === "Program" ||
        (container?.type === "ExportNamedDeclaration" && anc[anc.length - 4]?.type === "Program"));
    if (!isTopLevel) {
      failTransform(
        id,
        node,
        `${fnName} must be directly assigned to a top-level value (e.g. \`myFn = ${fnName} ... { ... }\`) so TanStack Start can generate a deterministic RPC endpoint.`
      );
    }
  };

  // Pass 1: rewrite valid outermost call expressions
  walkAst(ast.program, (node, ancestors) => {
    if (hoistedDeclNodes.has(node)) return false;
    if (node.type !== "CallExpression") return true;
    const parent = ancestors[ancestors.length - 1];
    if (parent && parent.type === "CallExpression" && parent.callee === node) {
      return true;
    }

    const { rootCallee, args: callArgs } = unwrapCurriedCalls(node);
    const member = getMemberName(rootCallee);

    let kind = null; // "serverFn" | "middleware"
    let fnName = null;
    let args = callArgs;

    if (member && serverFnNs && member.obj === serverFnNs && SERVER_FN_NAMES.has(member.prop)) {
      kind = "serverFn";
      fnName = member.prop;
    } else if (
      member &&
      middlewareNs &&
      member.obj === middlewareNs &&
      MIDDLEWARE_NAMES.has(member.prop)
    ) {
      kind = "middleware";
      fnName = member.prop;
    } else if (rootCallee.type === "Identifier" && hoistedPartials.has(rootCallee.name)) {
      const partial = hoistedPartials.get(rootCallee.name);
      kind = "serverFn";
      fnName = partial.fnName;
      args = [...partial.boundArgs, ...callArgs];
      partial.usedCount += 1;
      handledIdentNodes.add(rootCallee);
    } else {
      return true;
    }

    const span = getReplacementSpan(node, ancestors);

    if (kind === "serverFn") {
      const lastArg = args[args.length - 1];

      if (SERVER_RPC_NAMES.has(fnName)) {
        assertTopLevelVar(fnName, node, span);
        const extracted = extractObjectProperties(lastArg, code);
        if (!extracted) {
          failTransform(
            id,
            node,
            `${fnName} must receive an inline record literal \`{ handler: ... }\` (not a variable) so server-only code is statically tree-shaken from client bundles.`
          );
        }
        const { props, propNodes } = extracted;

        const isForm = fnName === "createFormServerFn";
        const isRaw = fnName === "createRawServerFn";
        const isPublic = fnName === "createPublicGetFn";
        const method = isForm ? "POST" : isPublic ? "GET" : detectHttpMethod(args.slice(0, -1), code);
        if (!method) {
          failTransform(id, node, `${fnName} requires a static HTTP method (GET or POST).`);
        }
        if (!props.handler) {
          failTransform(id, node, `${fnName} requires a \`handler\` field in its inline record literal.`);
        }
        if (isPublic && !props.cacheHeaders) {
          failTransform(id, node, `createPublicGetFn requires a \`cacheHeaders\` field in its inline record literal.`);
        }
        if (isPublic && props.middleware) {
          failTransform(id, node, `createPublicGetFn does not allow \`middleware\`.`);
        }
        const check = isForm ? "runFormValidatorOrThrow" : "runValidatorOrThrow";
        const validator = isForm ? props.formValidator : props.inputValidator;
        let handlerExpr;
        if (isRaw) {
          handlerExpr = `.handler(async (ctx) => ${serverFnNs}.runServerMToWebResponse((${props.handler})(ctx))())`;
        } else if (isPublic) {
          needsServerBridge = true;
          // The `Wire output` dictionary comes right before the record.
          const wireOutArg = args[args.length - 2];
          if (!wireOutArg) {
            failTransform(id, node, `createPublicGetFn call is missing its Wire dictionary argument.`);
          }
          const wireOutSrc = code.slice(wireOutArg.start, wireOutArg.end);
          const notFoundHeaders = props.notFoundCacheHeaders ?? "[]";
          handlerExpr = `.handler(async (ctx) => __tss_Server.runPublicServerMToWirePromise(${wireOutSrc})(${props.cacheHeaders})(${notFoundHeaders})((${props.handler})({ data: ctx.data }))())`;
        } else {
          // The `Wire output` dictionary comes right before the method and the record.
          const wireOutArg = args[args.length - (isForm ? 2 : 3)];
          if (!wireOutArg) {
            failTransform(id, node, `${fnName} call is missing its Wire dictionary argument.`);
          }
          const wireOutSrc = code.slice(wireOutArg.start, wireOutArg.end);
          handlerExpr = `.handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${wireOutSrc})((${props.handler})(ctx))())`;
        }

        neededStartImports.add("createServerFn");
        if (member) handledCalleeNodes.add(rootCallee);
        recordTopLevelBinding(span);
        clientSurvivingOverride.set(
          span.spanNode,
          !isPublic && propNodes.middleware ? [propNodes.middleware] : []
        );
        ms.overwrite(
          span.start,
          span.end,
          `createServerFn({ method: "${method}" })` +
            (!isPublic && props.middleware ? `.middleware(${props.middleware})` : "") +
            (validator ? `.validator((raw) => ${serverFnNs}.${check}(${validator})(raw)${isForm ? "()" : ""})` : "") +
            handlerExpr
        );
        transformed = true;
        return false;
      }

      if (fnName === "createServerOnlyFn") {
        if (args.length !== 1) {
          failTransform(
            id,
            node,
            `createServerOnlyFn must be called directly with a single function argument.`
          );
        }
        const fnSrc = code.slice(lastArg.start, lastArg.end);
        neededStartImports.add("createServerOnlyFn");
        if (member) handledCalleeNodes.add(rootCallee);
        needsAffBridge = true;
        recordTopLevelBinding(span);
        clientSurvivingOverride.set(span.spanNode, []);
        ms.overwrite(
          span.start,
          span.end,
          `/* #__PURE__ */ ((__fn) => (a) => __tss_toAffE(() => __fn(a)))(createServerOnlyFn((a) => ${serverFnNs}.runServerMToPromise((${fnSrc})(a))()))`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createClientOnlyFn") {
        if (args.length !== 1) {
          failTransform(
            id,
            node,
            `createClientOnlyFn must be called directly with a single function argument.`
          );
        }
        const fnSrc = code.slice(lastArg.start, lastArg.end);
        neededStartImports.add("createClientOnlyFn");
        if (member) handledCalleeNodes.add(rootCallee);
        recordTopLevelBinding(span);
        ms.overwrite(
          span.start,
          span.end,
          `/* #__PURE__ */ ((__fn) => (a) => () => __fn(a))(createClientOnlyFn((a) => (${fnSrc})(a)()))`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createIsomorphicFn") {
        const extracted = extractObjectProperties(lastArg, code);
        if (!extracted || !extracted.props.server || !extracted.props.client) {
          failTransform(
            id,
            node,
            `createIsomorphicFn must receive an inline record literal \`{ server: ..., client: ... }\`.`
          );
        }
        const { props, propNodes } = extracted;
        neededStartImports.add("createIsomorphicFn");
        if (member) handledCalleeNodes.add(rootCallee);
        needsAffBridge = true;
        recordTopLevelBinding(span);
        clientSurvivingOverride.set(span.spanNode, [propNodes.client]);
        ms.overwrite(
          span.start,
          span.end,
          `/* #__PURE__ */ ((__fn) => (a) => __tss_toAffE(() => __fn(a)))(createIsomorphicFn().server((a) => ${serverFnNs}.runServerMToPromise((${props.server})(a))()).client((a) => ${serverFnNs}.runClientAffMToPromise((${props.client})(a))()))`
        );
        transformed = true;
        return false;
      }
    }

    if (kind === "middleware") {
      const lastArg = args[args.length - 1];
      const extracted = extractObjectProperties(lastArg, code);
      if (!extracted || !extracted.props.server) {
        failTransform(
          id,
          node,
          `${fnName} must receive an inline record literal \`{ server: ... }\` so server logic is statically stripped from client bundles.`
        );
      }
      const { props } = extracted;
      const mwType = fnName === "createRequestMiddleware" ? "request" : "function";
      neededStartImports.add("createMiddleware");
      if (member) handledCalleeNodes.add(rootCallee);
      recordTopLevelBinding(span);
      clientSurvivingOverride.set(span.spanNode, []);
      const serverArgs =
        mwType === "request"
          ? `async ({ request, pathname, handlerType, serverFnMeta, next, context }) => { const __ht = handlerType ?? (serverFnMeta ? "serverFn" : "router"); const __isLifted = !handlerType && Boolean(serverFnMeta); const __isServerFn = __ht === "serverFn" || request?.headers?.get?.("x-tsr-serverfn") === "true"; const __run = __isLifted ? ${middlewareNs}.runLiftedRequestMiddlewareServer : ${middlewareNs}.runRequestMiddlewareServer(__isServerFn); return __run((${props.server})({ request, pathname: pathname ?? (request ? new URL(request.url, "http://localhost").pathname : ""), handlerType: ${middlewareNs}.parseHandlerType(__ht), context: context ?? {}, next: (added) => ${middlewareNs}.awaitNext(() => next({ context: added })) }))(); }`
          : `async ({ method, signal, request, next, context }) => ${middlewareNs}.runMiddlewareServer((${props.server})({ method: method ?? "GET", signal: signal ?? request?.signal ?? new AbortController().signal, context: context ?? {}, next: (added) => ${middlewareNs}.awaitNext(() => next({ context: added })) }))()`;
      ms.overwrite(
        span.start,
        span.end,
        `createMiddleware({ type: "${mwType}" }).server(${serverArgs})`
      );
      transformed = true;
      return false;
    }

    return true;
  });

  // Erase now-dead compiler-generated partial declarations once all uses are rewritten
  for (const [localName, partial] of hoistedPartials.entries()) {
    if (partial.usedCount === 0) {
      failTransform(
        id,
        partial.stmtNode,
        `Unused partial application \`${localName}\` of \`${partial.fnName}\`.`
      );
    }
    ms.overwrite(partial.stmtNode.start, partial.stmtNode.end, "");
  }

  // Pass 2: Fail loudly if ANY reference to a compiler primitive or hoisted partial escaped rewriting
  walkAst(ast.program, (node, ancestors) => {
    if (node.type === "MemberExpression") {
      if (handledCalleeNodes.has(node)) return true;
      const member = getMemberName(node);
      if (!member) return true;
      if (serverFnNs && member.obj === serverFnNs && SERVER_FN_NAMES.has(member.prop)) {
        failTransform(
          id,
          node,
          `Unrewritten reference to \`${member.prop}\`. Do not alias, partially apply, or pass \`${member.prop}\` as a value; invoke it directly with an inline record literal.`
        );
      }
      if (middlewareNs && member.obj === middlewareNs && MIDDLEWARE_NAMES.has(member.prop)) {
        failTransform(
          id,
          node,
          `Unrewritten reference to \`${member.prop}\`. Invoke \`${member.prop}\` directly with an inline \`{ server: ... }\` record literal.`
        );
      }
      return true;
    }

    if (node.type === "Identifier" && hoistedPartials.has(node.name)) {
      if (handledIdentNodes.has(node)) return true;
      const parent = ancestors[ancestors.length - 1];
      // Ignore property names like `obj.createServerFn` or `{ createServerFn: ... }`
      if (
        parent &&
        ((parent.type === "MemberExpression" && !parent.computed && parent.property === node) ||
          (parent.type === "ObjectProperty" && !parent.computed && parent.key === node))
      ) {
        return true;
      }
      failTransform(
        id,
        node,
        `Unrewritten reference to hoisted partial \`${node.name}\`. Do not alias or pass server function factories as values.`
      );
    }

    return true;
  });

  if (!transformed) return null;

  if (isClient) {
    pruneClientServerOnlyExports({
      ast,
      ms,
      id,
      coreFnDir,
      pureScriptExports,
      hoistedDeclNodes,
      clientSurvivingOverride,
      transformedBindingNames,
    });
  }

  const imports = [];
  if (neededStartImports.size > 0) {
    imports.push(
      `import { ${Array.from(neededStartImports).sort().join(", ")} } from "@tanstack/react-start";`
    );
  }
  if (needsAffBridge) {
    const baseSpec = serverFnImportSpec || middlewareImportSpec;
    const promiseSpec = baseSpec.replace(
      /TanStack\.Start\.(ServerFn|Middleware)\/index\.js$/,
      "TanStack.Router.Promise/index.js"
    );
    imports.push(`import { toAffE as __tss_toAffE } from "${promiseSpec}";`);
  }
  if (needsServerBridge) {
    const serverSpec = serverFnImportSpec.replace(
      /TanStack\.Start\.ServerFn\/index\.js$/,
      "TanStack.Start.Server/index.js"
    );
    imports.push(`import * as __tss_Server from "${serverSpec}";`);
  }

  if (imports.length > 0) {
    ms.prepend(`${imports.join("\n")}\n`);
  }

  return {
    code: ms.toString(),
    map: ms.generateMap({ hires: true }),
  };
}

const UNSAFE_TOP_LEVEL_RE =
  /\b(?:unsafePerformEffect|Effect(?:\$d|_|\.)Unsafe|createContext|createServerRef)\b/;

/**
 * Whether a compiled PureScript `index.js` module is safe to mark with
 * `moduleSideEffects: false` in client production builds so Rollup/Rolldown
 * can drop unused PureScript modules and re-export barrels.
 *
 * Excludes `foreign*.js` (caller checks `basename === "index.js"`) and any
 * module referencing `unsafePerformEffect` / `Effect.Unsafe` / `createContext` /
 * `createServerRef`.
 */
export function isPureCompiledPureScriptModule(code) {
  return !UNSAFE_TOP_LEVEL_RE.test(code);
}

const PURE_START_FACTORY_RE =
  /\b(?:createServerFn|createMiddleware|createServerOnlyFn|createClientOnlyFn|createIsomorphicFn)\b/;

function getChainRootIdentifier(node) {
  let current = node;
  while (current) {
    if (current.type === "CallExpression") {
      current = current.callee;
      continue;
    }
    if (current.type === "MemberExpression") {
      current = current.object;
      continue;
    }
    break;
  }
  return current?.type === "Identifier" ? current.name : null;
}

/**
 * Post-transform for client production builds (runs AFTER `@tanstack/start-plugin-core`).
 *
 * Wraps compiled client `createServerFn(...)...handler(createClientRpc(...))`,
 * `createMiddleware(...)`, `createServerOnlyFn(...)`, `createClientOnlyFn(...)`,
 * and `createIsomorphicFn(...)` top-level variable initializers in
 * `/* #__PURE__ *\/ (() => (...))()` so Rollup/Rolldown can tree-shake unused
 * server functions and middleware out of client bundles.
 */
export function annotateClientPureStartCalls(code) {
  if (!PURE_START_FACTORY_RE.test(code) || !code.includes("@tanstack/react-start")) {
    return null;
  }

  let ast;
  try {
    ast = parse(code, { sourceType: "module", plugins: ["importMeta"] });
  } catch {
    return null;
  }

  const startFactories = new Set();
  for (const stmt of ast.program.body) {
    if (stmt.type !== "ImportDeclaration") continue;
    if (stmt.source.value !== "@tanstack/react-start") continue;
    for (const spec of stmt.specifiers) {
      if (spec.type !== "ImportSpecifier") continue;
      const imported =
        spec.imported.type === "Identifier" ? spec.imported.name : spec.imported.value;
      if (
        imported === "createServerFn" ||
        imported === "createMiddleware" ||
        imported === "createServerOnlyFn" ||
        imported === "createClientOnlyFn" ||
        imported === "createIsomorphicFn"
      ) {
        startFactories.add(spec.local.name);
      }
    }
  }

  if (startFactories.size === 0) return null;

  const isPureStartInit = (init) => {
    if (!init || init.type !== "CallExpression") return false;
    const rootId = getChainRootIdentifier(init);
    if (rootId && startFactories.has(rootId)) return true;
    // Also match our 1-arg wrapper IIFE `((__fn) => ...)(createServerOnlyFn/ClientOnlyFn/IsomorphicFn(...))`
    if (
      init.callee.type === "ArrowFunctionExpression" &&
      init.arguments.length === 1 &&
      init.arguments[0].type === "CallExpression"
    ) {
      const innerRoot = getChainRootIdentifier(init.arguments[0]);
      if (innerRoot && startFactories.has(innerRoot)) return true;
    }
    return false;
  };

  const ms = new MagicString(code);
  let changed = false;

  for (const stmt of ast.program.body) {
    const varDecl =
      stmt.type === "VariableDeclaration"
        ? stmt
        : stmt.type === "ExportNamedDeclaration" && stmt.declaration?.type === "VariableDeclaration"
          ? stmt.declaration
          : null;
    if (!varDecl) continue;

    for (const decl of varDecl.declarations) {
      if (!decl.init || !isPureStartInit(decl.init)) continue;
      ms.overwrite(
        decl.init.start,
        decl.init.end,
        `/* #__PURE__ */ (() => (${code.slice(decl.init.start, decl.init.end)}))()`
      );
      changed = true;
    }
  }

  if (!changed) return null;
  return {
    code: ms.toString(),
    map: ms.generateMap({ hires: true }),
  };
}
