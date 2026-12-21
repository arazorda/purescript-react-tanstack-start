import * as ReactStart from "@tanstack/react-start";

export function invokeServerFn_(fn) {
  return fn();
}

export function invokeServerFnWith_(fn, data) {
  return fn({ data });
}

export function useServerFn_(fn) {
  return ReactStart.useServerFn(fn);
}

// Runtime fallbacks used only outside Vite bundling (e.g. PureScript unit tests).
// Accessed dynamically via bracket notation so `@tanstack/start-plugin-core` does not
// mistake these library helpers for user-authored RPC call sites.
const mkServerFn = ReactStart["create" + "ServerFn"];
const mkServerOnly = ReactStart["create" + "ServerOnlyFn"];
const mkClientOnly = ReactStart["create" + "ClientOnlyFn"];
const mkIsomorphic = ReactStart["create" + "IsomorphicFn"];

export function runtimeCreateServerFn_(method, runHandler) {
  return mkServerFn({ method }).handler(async (ctx) => runHandler(ctx)());
}

export function runtimeCreateValidatedServerFn_(method, runValidator, runHandler) {
  return mkServerFn({ method })
    .validator((raw) => runValidator(raw))
    .handler(async (ctx) => runHandler(ctx)());
}

export function runtimeCreateServerFnWithMiddleware_(method, middleware, runHandler) {
  return mkServerFn({ method })
    .middleware(middleware)
    .handler(async (ctx) => runHandler(ctx)());
}

export function runtimeCreateValidatedServerFnWithMiddleware_(
  method,
  middleware,
  runValidator,
  runHandler
) {
  return mkServerFn({ method })
    .middleware(middleware)
    .validator((raw) => runValidator(raw))
    .handler(async (ctx) => runHandler(ctx)());
}

export function runtimeCreateServerOnlyFn_(fn) {
  return mkServerOnly((a) => fn(a)());
}

export function runtimeCreateClientOnlyFn_(fn) {
  return mkClientOnly((a) => fn(a)());
}

export function runtimeCreateIsomorphicFn_(serverFn, clientFn) {
  return mkIsomorphic().server(serverFn).client(clientFn);
}

const VALIDATION_PREFIX = "__PS_VALIDATION_ERROR__:";

export function throwValidationError_(msg) {
  const err = new Error(VALIDATION_PREFIX + msg);
  err.name = "ValidationError";
  throw err;
}

export function classifyError_(mkValidation, mkServer, err) {
  const msg = err && err.message ? String(err.message) : String(err);
  if (msg.startsWith(VALIDATION_PREFIX)) {
    return mkValidation(msg.slice(VALIDATION_PREFIX.length));
  }
  if (err && err.name === "ValidationError") {
    return mkValidation(msg);
  }
  return mkServer(msg);
}
