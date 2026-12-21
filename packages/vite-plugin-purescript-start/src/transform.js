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

const SERVER_RPC_NAMES = new Set([
  "createServerFn",
  "createValidatedServerFn",
  "createServerFnWithMiddleware",
  "createValidatedServerFnWithMiddleware",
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
  return null;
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
 * PureScript may wrap calls in a zero-arg IIFE `(function () { return <expr>; })()`.
 * Lift the replacement span to the outer IIFE and return its parent AST node so we
 * can verify `createServerFn*` is bound directly to a `VariableDeclarator`.
 */
function getReplacementSpan(node, ancestors) {
  const n = ancestors.length;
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
        outerParent: n >= 5 ? ancestors[n - 5] : null,
      };
    }
  }
  return {
    start: node.start,
    end: node.end,
    outerParent: n >= 1 ? ancestors[n - 1] : null,
  };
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
 * Fails loudly at build time on any non-rewriteable reference (aliased factory,
 * non-literal spec variable, or non-top-level ServerFn) so server code can never
 * silently leak into client bundles.
 */
export function transformPureScriptStart(code, id) {
  if (
    !code.includes("TanStack.Start.ServerFn") &&
    !code.includes("TanStack.Start.Middleware")
  ) {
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

  const ms = new MagicString(code);
  const neededStartImports = new Set();
  const handledCalleeNodes = new Set();
  let needsAffBridge = false;
  let transformed = false;

  const assertTopLevelVar = (fnName, node, span) => {
    if (!span.outerParent || span.outerParent.type !== "VariableDeclarator") {
      failTransform(
        id,
        node,
        `${fnName} must be directly assigned to a top-level value (e.g. \`myFn = ${fnName} GET { ... }\`) so TanStack Start can generate a deterministic RPC endpoint.`
      );
    }
  };

  // Pass 1: rewrite valid outermost call expressions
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

      if (SERVER_RPC_NAMES.has(fnName)) {
        assertTopLevelVar(fnName, node, span);
        const props = extractObjectProperties(lastArg, code);
        if (!props) {
          failTransform(
            id,
            node,
            `${fnName} must receive an inline record literal \`{ handler: ... }\` (not a variable) so server-only code is statically tree-shaken from client bundles.`
          );
        }
        const method = detectHttpMethod(args.slice(0, -1), code);
        if (!method) {
          failTransform(id, node, `${fnName} requires a static HTTP method (GET or POST).`);
        }

        const expectedMinArgs =
          fnName === "createServerFn" || fnName === "createServerFnWithMiddleware" ? 4 : 5;
        if (args.length < expectedMinArgs) {
          failTransform(
            id,
            node,
            `${fnName} appears partially applied (got ${args.length} args, expected ${expectedMinArgs}). Apply all arguments inline.`
          );
        }

        // dictWireOutput is always args[args.length - 3] (right before method and spec)
        const wireOutArg = args[args.length - 3];
        const wireOutSrc = code.slice(wireOutArg.start, wireOutArg.end);
        const encodeExpr = `(${wireOutSrc}).toWire`;

        neededStartImports.add("createServerFn");
        handledCalleeNodes.add(rootCallee);

        if (fnName === "createServerFn") {
          if (!props.handler) {
            failTransform(id, node, `createServerFn record is missing \`handler\`.`);
          }
          ms.overwrite(
            span.start,
            span.end,
            `createServerFn({ method: "${method}" }).handler(async () => ${serverFnNs}.runServerMToWirePromise(${encodeExpr})(${props.handler})())`
          );
          transformed = true;
          return false;
        }

        if (fnName === "createValidatedServerFn") {
          if (!props.handler || !props.inputValidator) {
            failTransform(id, node, `createValidatedServerFn record must include \`inputValidator\` and \`handler\`.`);
          }
          ms.overwrite(
            span.start,
            span.end,
            `createServerFn({ method: "${method}" }).validator((raw) => ${serverFnNs}.runValidatorOrThrow(${props.inputValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${encodeExpr})((${props.handler})(ctx))())`
          );
          transformed = true;
          return false;
        }

        if (fnName === "createServerFnWithMiddleware") {
          if (!props.handler || !props.middleware) {
            failTransform(id, node, `createServerFnWithMiddleware record must include \`middleware\` and \`handler\`.`);
          }
          ms.overwrite(
            span.start,
            span.end,
            `createServerFn({ method: "${method}" }).middleware(${props.middleware}).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${encodeExpr})((${props.handler})(ctx))())`
          );
          transformed = true;
          return false;
        }

        if (fnName === "createValidatedServerFnWithMiddleware") {
          if (!props.handler || !props.inputValidator || !props.middleware) {
            failTransform(
              id,
              node,
              `createValidatedServerFnWithMiddleware record must include \`middleware\`, \`inputValidator\`, and \`handler\`.`
            );
          }
          ms.overwrite(
            span.start,
            span.end,
            `createServerFn({ method: "${method}" }).middleware(${props.middleware}).validator((raw) => ${serverFnNs}.runValidatorOrThrow(${props.inputValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${encodeExpr})((${props.handler})(ctx))())`
          );
          transformed = true;
          return false;
        }
      }

      if (fnName === "createServerOnlyFn") {
        if (args.length !== 1) {
          failTransform(id, node, `createServerOnlyFn must be called directly with a single function argument.`);
        }
        const fnSrc = code.slice(lastArg.start, lastArg.end);
        neededStartImports.add("createServerOnlyFn");
        handledCalleeNodes.add(rootCallee);
        needsAffBridge = true;
        ms.overwrite(
          span.start,
          span.end,
          `((__fn) => (a) => __tss_toAffE(() => __fn(a)))(createServerOnlyFn((a) => ${serverFnNs}.runServerMToPromise((${fnSrc})(a))()))`
        );
        transformed = true;
        return false;
      }

      if (fnName === "createClientOnlyFn") {
        if (args.length !== 1) {
          failTransform(id, node, `createClientOnlyFn must be called directly with a single function argument.`);
        }
        const fnSrc = code.slice(lastArg.start, lastArg.end);
        neededStartImports.add("createClientOnlyFn");
        handledCalleeNodes.add(rootCallee);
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
        if (!props || !props.server || !props.client) {
          failTransform(
            id,
            node,
            `createIsomorphicFn must receive an inline record literal \`{ server: ..., client: ... }\`.`
          );
        }
        neededStartImports.add("createIsomorphicFn");
        handledCalleeNodes.add(rootCallee);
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
      if (!props || !props.server) {
        failTransform(
          id,
          node,
          `${fnName} must receive an inline record literal \`{ server: ... }\` so server logic is statically stripped from client bundles.`
        );
      }
      const mwType = fnName === "createRequestMiddleware" ? "request" : "function";
      neededStartImports.add("createMiddleware");
      handledCalleeNodes.add(rootCallee);
      needsAffBridge = true;
      ms.overwrite(
        span.start,
        span.end,
        `createMiddleware({ type: "${mwType}" }).server(async ({ next, context }) => __tss_fromAff((${props.server})({ context: context ?? {}, next: (added) => __tss_toAffE(() => next({ context: added })) }))())`
      );
      transformed = true;
      return false;
    }

    return true;
  });

  // Pass 2: Fail loudly if ANY reference to a compiler primitive escaped rewriting
  // (e.g. aliased `var f = TanStack_Start_ServerFn.createServerFn` or passed as higher-order arg).
  walkAst(ast.program, (node) => {
    if (node.type !== "MemberExpression") return true;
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
