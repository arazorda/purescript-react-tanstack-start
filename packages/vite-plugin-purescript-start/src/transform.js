import { parse } from "@babel/parser";
import MagicString from "magic-string";

const SERVER_FN_MODULE_RE = /TanStack\.Start\.ServerFn\/index\.js$/;
const MIDDLEWARE_MODULE_RE = /TanStack\.Start\.Middleware\/index\.js$/;

const SERVER_FN_NAMES = new Set([
  "createServerFn",
  "createValidatedServerFn",
  "createServerFnWithMiddleware",
  "createValidatedServerFnWithMiddleware",
  "createFormServerFn",
  "createFormServerFnWithMiddleware",
  "createServerOnlyFn",
  "createClientOnlyFn",
  "createIsomorphicFn",
]);

const SERVER_RPC_NAMES = new Set([
  "createServerFn",
  "createValidatedServerFn",
  "createServerFnWithMiddleware",
  "createValidatedServerFnWithMiddleware",
  "createFormServerFn",
  "createFormServerFnWithMiddleware",
]);

const FORM_RPC_NAMES = new Set([
  "createFormServerFn",
  "createFormServerFnWithMiddleware",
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
    return { start: invocation.start, end: invocation.end, outerParent: ancestors[n - 3] };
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
 * Handles PureScript's compiler-generated top-level dictionary partial applications
 * (e.g. `var createServerFn = TanStack_Start_ServerFn.createServerFn(isHttpMethodGET)`),
 * while failing loudly on any user aliasing, non-literal spec variable, or unrewritten
 * primitive reference so server code can never silently leak into client bundles.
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
    if (args.length === 0) continue;

    // Last argument must NOT be an object literal (if it is, this is a full call, not a partial)
    const lastArg = args[args.length - 1];
    if (lastArg.type === "ObjectExpression") continue;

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
  let needsAffBridge = false;
  let transformed = false;

  const assertTopLevelVar = (fnName, node, span) => {
    if (!span.outerParent || span.outerParent.type !== "VariableDeclarator") {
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
        const props = extractObjectProperties(lastArg, code);
        if (!props) {
          failTransform(
            id,
            node,
            `${fnName} must receive an inline record literal \`{ handler: ... }\` (not a variable) so server-only code is statically tree-shaken from client bundles.`
          );
        }

        neededStartImports.add("createServerFn");
        if (member) handledCalleeNodes.add(rootCallee);

        if (FORM_RPC_NAMES.has(fnName)) {
          if (args.length < 2) {
            failTransform(
              id,
              node,
              `${fnName} appears partially applied (got ${args.length} args, expected 2). Apply all arguments inline.`
            );
          }
          const wireOutArg = args[args.length - 2];
          const wireOutSrc = code.slice(wireOutArg.start, wireOutArg.end);

          if (fnName === "createFormServerFn") {
            if (!props.handler || !props.formValidator) {
              failTransform(
                id,
                node,
                `createFormServerFn record must include \`formValidator\` and \`handler\`.`
              );
            }
            ms.overwrite(
              span.start,
              span.end,
              `createServerFn({ method: "POST" }).validator((raw) => ${serverFnNs}.runFormValidatorOrThrow(${props.formValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${wireOutSrc})((${props.handler})(ctx))())`
            );
            transformed = true;
            return false;
          }

          if (fnName === "createFormServerFnWithMiddleware") {
            if (!props.handler || !props.formValidator || !props.middleware) {
              failTransform(
                id,
                node,
                `createFormServerFnWithMiddleware record must include \`middleware\`, \`formValidator\`, and \`handler\`.`
              );
            }
            ms.overwrite(
              span.start,
              span.end,
              `createServerFn({ method: "POST" }).middleware(${props.middleware}).validator((raw) => ${serverFnNs}.runFormValidatorOrThrow(${props.formValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${wireOutSrc})((${props.handler})(ctx))())`
            );
            transformed = true;
            return false;
          }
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

        if (fnName === "createServerFn") {
          if (!props.handler) {
            failTransform(id, node, `createServerFn record is missing \`handler\`.`);
          }
          ms.overwrite(
            span.start,
            span.end,
            `createServerFn({ method: "${method}" }).handler(async () => ${serverFnNs}.runServerMToWirePromise(${wireOutSrc})(${props.handler})())`
          );
          transformed = true;
          return false;
        }

        if (fnName === "createValidatedServerFn") {
          if (!props.handler || !props.inputValidator) {
            failTransform(
              id,
              node,
              `createValidatedServerFn record must include \`inputValidator\` and \`handler\`.`
            );
          }
          ms.overwrite(
            span.start,
            span.end,
            `createServerFn({ method: "${method}" }).validator((raw) => ${serverFnNs}.runValidatorOrThrow(${props.inputValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${wireOutSrc})((${props.handler})(ctx))())`
          );
          transformed = true;
          return false;
        }

        if (fnName === "createServerFnWithMiddleware") {
          if (!props.handler || !props.middleware) {
            failTransform(
              id,
              node,
              `createServerFnWithMiddleware record must include \`middleware\` and \`handler\`.`
            );
          }
          ms.overwrite(
            span.start,
            span.end,
            `createServerFn({ method: "${method}" }).middleware(${props.middleware}).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${wireOutSrc})((${props.handler})(ctx))())`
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
            `createServerFn({ method: "${method}" }).middleware(${props.middleware}).validator((raw) => ${serverFnNs}.runValidatorOrThrow(${props.inputValidator})(raw)).handler(async (ctx) => ${serverFnNs}.runServerMToWirePromise(${wireOutSrc})((${props.handler})(ctx))())`
          );
          transformed = true;
          return false;
        }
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
          failTransform(
            id,
            node,
            `createClientOnlyFn must be called directly with a single function argument.`
          );
        }
        const fnSrc = code.slice(lastArg.start, lastArg.end);
        neededStartImports.add("createClientOnlyFn");
        if (member) handledCalleeNodes.add(rootCallee);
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
        if (member) handledCalleeNodes.add(rootCallee);
        needsAffBridge = true;
        ms.overwrite(
          span.start,
          span.end,
          `((__fn) => (a) => __tss_toAffE(() => __fn(a)))(createIsomorphicFn().server((a) => ${serverFnNs}.runServerMToPromise((${props.server})(a))()).client(async (a) => (${props.client})(a)()))`
        );
        transformed = true;
        return false;
      }
    }

    if (kind === "middleware") {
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
      if (member) handledCalleeNodes.add(rootCallee);
      ms.overwrite(
        span.start,
        span.end,
        `createMiddleware({ type: "${mwType}" }).server(async ({ next, context }) => ${middlewareNs}.runMiddlewareServer((${props.server})({ context: context ?? {}, next: (added) => ${middlewareNs}.awaitNext(() => next({ context: added })) }))())`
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
    imports.push(`import { toAffE as __tss_toAffE } from "${promiseSpec}";`);
  }

  if (imports.length > 0) {
    ms.prepend(`${imports.join("\n")}\n`);
  }

  return {
    code: ms.toString(),
    map: ms.generateMap({ hires: true }),
  };
}
