import * as React from "react";
import * as ReactStart from "@tanstack/react-start";
import { isRedirect, isNotFound, useRouter } from "@tanstack/react-router";

const REDIRECT_TAG = "__psRedirectSignal";
const NOT_FOUND_TAG = "__psNotFoundSignal";

function wrapRouterSignal(val) {
  if (isRedirect(val)) {
    const err = new Error("TanStack Router Redirect");
    err[REDIRECT_TAG] = val;
    throw err;
  }
  if (isNotFound(val)) {
    const err = new Error("TanStack Router NotFound");
    err[NOT_FOUND_TAG] = true;
    throw err;
  }
  // Wire values cannot be raw HTTP responses. A middleware short circuit
  // must never be interpreted as the handler's successful output.
  if (val instanceof Response) {
    throw new Error(`Server function returned HTTP ${val.status} ${val.statusText}`.trim());
  }
  return val;
}

async function runChecked(promise) {
  try {
    const res = await promise;
    return wrapRouterSignal(res);
  } catch (err) {
    wrapRouterSignal(err);
    throw err;
  }
}

export function invokeServerFn_(fn) {
  return runChecked(fn());
}

export function invokeServerFnWith_(fn, data) {
  return runChecked(fn({ data }));
}

export function invokeFormServerFn_(fn, formData) {
  return runChecked(fn({ data: formData }));
}

export function invokeServerFnAbortable_(fn, signal) {
  return runChecked(fn({ signal }));
}

export function invokeServerFnWithAbortable_(fn, data, signal) {
  return runChecked(fn({ data, signal }));
}

export function invokeFormServerFnAbortable_(fn, formData, signal) {
  return runChecked(fn({ data: formData, signal }));
}

// Safe React hook replacement for `@tanstack/react-start`'s `useServerFn`:
// When a server function redirects, triggers `router.navigate(...)` AND throws
// a tagged redirect signal so PureScript returns `Left (RedirectError raw)`
// instead of passing `undefined` into `fromWire`.
export function useServerFnSafe_(serverFn) {
  const router = useRouter();
  return React.useCallback(
    async (...args) => {
      try {
        const res = await serverFn(...args);
        if (isRedirect(res)) throw res;
        if (isNotFound(res)) throw res;
        return res;
      } catch (err) {
        if (isRedirect(err)) {
          if (err && err.options && router && router.stores && router.stores.location) {
            err.options._fromLocation = router.stores.location.get();
          }
          if (router && typeof router.resolveRedirect === "function") {
            await router.navigate(router.resolveRedirect(err).options);
          }
          wrapRouterSignal(err);
        }
        if (isNotFound(err)) {
          wrapRouterSignal(err);
        }
        throw err;
      }
    },
    [router, serverFn]
  );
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
  return mkIsomorphic()
    .server((a) => serverFn(a)())
    .client(async (a) => clientFn(a)());
}

export function checkFormData_(mkLeft) {
  return (mkRight) => (raw) =>
    typeof FormData !== "undefined" && raw instanceof FormData
      ? mkRight(raw)
      : mkLeft("Expected FormData");
}

const VALIDATION_PREFIX = "__PS_VALIDATION_ERROR__:";

export function throwValidationError_(msg) {
  const err = new Error(VALIDATION_PREFIX + msg);
  err.name = "ValidationError";
  err[Symbol.for("purescript-tanstack-start/public-error")] = true;
  throw err;
}

export function classifyError_(mkValidation, mkServer, mkRedirect, notFoundErr, err) {
  if (err && err[REDIRECT_TAG]) {
    return mkRedirect(err[REDIRECT_TAG]);
  }
  if (err && err[NOT_FOUND_TAG]) {
    return notFoundErr;
  }
  if (isRedirect(err)) {
    return mkRedirect(err);
  }
  if (isNotFound(err)) {
    return notFoundErr;
  }
  const msg = err && err.message ? String(err.message) : String(err);
  if (msg.startsWith(VALIDATION_PREFIX)) {
    return mkValidation(msg.slice(VALIDATION_PREFIX.length));
  }
  if (err && err.name === "ValidationError") {
    return mkValidation(msg);
  }
  return mkServer(msg);
}
