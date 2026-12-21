import { parse } from "@babel/parser";
import MagicString from "magic-string";

const SERVER_FN_MODULE_RE = /TanStack\.Start\.ServerFn\/index\.js$/;
const MIDDLEWARE_MODULE_RE = /TanStack\.Start\.Middleware\/index\.js$/;

const SERVER_FN_NAMES = new Set([
  "createServerFn",
  "createValidatedServerFn",
  "createServerFnWithMiddleware",
  "createValidatedServerFnWithMiddleware",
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
  for (const arg of args) {
    const src = code.slice(arg.start, arg.end);
    if (/\bPOST\b|isHttpMethodPOST/.test(src)) return "POST";
    if (/\bGET\b|isHttpMethodGET/.test(src)) return "GET";
  }
  return "GET";
}

function extractObjectProperties(node, code) {
  if (!node || node.type !== "ObjectExpression") return null;
  const props = {};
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
  }
  return props;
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
 * PureScript wraps calls containing erased empty typeclass dictionaries (like `Serializable`)
 * in a zero-arg IIFE: `(function () { return <expr>; })()`.
 * TanStack Start's compiler requires `createServerFn(...)` to be directly assigned to a
 * variable declarator, so we lift replacement up to the enclosing single-return IIFE.
 */
function getReplacementSpan(node, ancestors) {
  const n = ancestors.length;
  if (n >= 3) {
    const ret = ancestors[n - 1];
    const block = ancestors[n - 2];
    const fn = ancestors[n - 3];
    const call = n >= 4 ? ancestors[n - 4] : null;
    if (
      ret.type === "ReturnStatement" &&
      ret.argument === node &&
      block.type === "BlockStatement" &&
      block.body.length === 1 &&
      fn.type === "FunctionExpression" &&
      fn.params.length === 0 &&
      call &&
      call.type === "CallExpression" &&
      call.callee === fn &&
      call.arguments.length === 0
    ) {
      return { start: call.start, end: call.end };
    }
  }
  return { start: node.start, end: node.end };
}

/**
 * Rewrite compiled PureScript ES module calls to `TanStack.Start.ServerFn` and
 * `TanStack.Start.Middleware` into canonical `@tanstack/react-start` AST chains
 * BEFORE `@tanstack/start-plugin-core` runs, enabling native RPC code splitting
 * and dead-code elimination of server-only PureScript modules from client bundles.
 */
export function transformPureScriptStart(code, id) {
  if (
    !code.includes("TanStack.Start.ServerFn") &&
    !code.includes("TanStack.Start.Middleware")
  ) {
    return null;
  }

  // Never transform the library's own implementation modules
  if (SERVER_FN_MODULE_RE.test(id) || MIDDLEWARE_MODULE_RE.test(id)) {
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

  const ms = new MagicString(code);
  const neededStartImports = new Set();
  let needsAffBridge = false;
  let transformed = false;

  // Track outermost CallExpressions we've already rewritten so we don't re-visit inner curried calls
  walkAst(ast.program, (node, ancestors) => {
    if (node.type !== "CallExpression") return true;
    const parent = ancestors[ancestors.length - 1];
    if (parent && parent.type === "CallExpression" && parent.callee === node) {
      return true;
    }

    const { rootCallee, args } = unwrapCurriedCalls(node);
    const member = getMemberName(rootCallee);
    if (!member) return true;
    const span = getReplacementSpan(node, ancestors);

    if (serverFnNs && member.obj === serverFnNs && SERVER_FN_NAMES.has(member.prop)) {
      const fnName = member.prop;
      const lastArg = args[args.length - 1];

      if (fnName === "createServerFn") {
        const props = extractObjectProperties(lastArg, code);
        if (!props || !props.handler) return true;
        const method = detectHttpMethod(args.slice(0, -1), code);
        neededStartImports.add("createServerFn");
        ms.overwrite(
          span.start,
          span.end,
          `createServerFn({ method: "${method}" }).handler(async () => ${serverFnNs}.runServerMToPromise(${props.handler})())`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createValidatedServerFn") {
        const props = extractObjectProperties(lastArg, code);
        if (!props || !props.handler || !props.inputValidator) return true;
        const method = detectHttpMethod(args.slice(0, -1), code);
        neededStartImports.add("createServerFn");
        ms.overwrite(
          span.start,
          span.end,
          `createServerFn({ method: "${method}" }).validator((raw) => ${serverFnNs}.runValidatorOrThrow(${props.inputValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToPromise((${props.handler})(ctx))())`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createServerFnWithMiddleware") {
        const props = extractObjectProperties(lastArg, code);
        if (!props || !props.handler || !props.middleware) return true;
        const method = detectHttpMethod(args.slice(0, -1), code);
        neededStartImports.add("createServerFn");
        const mwExpr = middlewareNs
          ? `${middlewareNs}.toRawMiddlewareArray(${props.middleware})`
          : props.middleware;
        ms.overwrite(
          span.start,
          span.end,
          `createServerFn({ method: "${method}" }).middleware(${mwExpr}).handler(async (ctx) => ${serverFnNs}.runServerMToPromise((${props.handler})(ctx))())`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createValidatedServerFnWithMiddleware") {
        const props = extractObjectProperties(lastArg, code);
        if (!props || !props.handler || !props.inputValidator || !props.middleware) {
          return true;
        }
        const method = detectHttpMethod(args.slice(0, -1), code);
        neededStartImports.add("createServerFn");
        const mwExpr = middlewareNs
          ? `${middlewareNs}.toRawMiddlewareArray(${props.middleware})`
          : props.middleware;
        ms.overwrite(
          span.start,
          span.end,
          `createServerFn({ method: "${method}" }).middleware(${mwExpr}).validator((raw) => ${serverFnNs}.runValidatorOrThrow(${props.inputValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToPromise((${props.handler})(ctx))())`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createServerOnlyFn" && lastArg) {
        const fnSrc = code.slice(lastArg.start, lastArg.end);
        neededStartImports.add("createServerOnlyFn");
        needsAffBridge = true;
        ms.overwrite(
          span.start,
          span.end,
          `((__fn) => (a) => __tss_toAffE(() => __fn(a)))(createServerOnlyFn((a) => ${serverFnNs}.runServerMToPromise((${fnSrc})(a))()))`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createClientOnlyFn" && lastArg) {
        const fnSrc = code.slice(lastArg.start, lastArg.end);
        neededStartImports.add("createClientOnlyFn");
        ms.overwrite(
          span.start,
          span.end,
          `((__fn) => (a) => () => __fn(a))(createClientOnlyFn((a) => (${fnSrc})(a)()))`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createIsomorphicFn") {
        const props = extractObjectProperties(lastArg, code);
        if (!props || !props.server || !props.client) return true;
        neededStartImports.add("createIsomorphicFn");
        ms.overwrite(
          span.start,
          span.end,
          `createIsomorphicFn().server(${props.server}).client(${props.client})`
        );
        transformed = true;
        return false;
      }
    }

    if (middlewareNs && member.obj === middlewareNs && MIDDLEWARE_NAMES.has(member.prop)) {
      const fnName = member.prop;
      const lastArg = args[args.length - 1];
      const props = extractObjectProperties(lastArg, code);
      if (!props || !props.server) return true;
      const mwType = fnName === "createRequestMiddleware" ? "request" : "function";
      neededStartImports.add("createMiddleware");
      needsAffBridge = true;
      ms.overwrite(
        span.start,
        span.end,
        `createMiddleware({ type: "${mwType}" }).server(async ({ next, context }) => __tss_fromAff((${props.server})({ context, next: (added) => __tss_toAffE(() => next({ context: added })) }))())`
      );
      transformed = true;
      return false;
    }

    return true;
  });

  if (!transformed) return null;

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
      "Control.Promise/index.js"
    );
    imports.push(
      `import { fromAff as __tss_fromAff, toAffE as __tss_toAffE } from "${promiseSpec}";`
    );
  }

  if (imports.length > 0) {
    ms.prepend(`${imports.join("\n")}\n`);
  }

  return {
    code: ms.toString(),
    map: ms.generateMap({ hires: true }),
  };
}
