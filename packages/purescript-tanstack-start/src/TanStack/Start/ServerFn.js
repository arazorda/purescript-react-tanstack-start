import * as React from "react";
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

export function invokeServerFn_(fn, data, signal) {
  return runChecked(fn({ data, signal: signal ?? undefined }));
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
