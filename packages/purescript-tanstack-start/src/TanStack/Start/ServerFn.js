import * as React from "react";
import { isRedirect, isNotFound } from "@tanstack/react-router";
import { useServerFn as useTanStackServerFn } from "@tanstack/react-start";

const REDIRECT_TAG = "__psRedirectSignal";
const NOT_FOUND_TAG = "__psNotFoundSignal";
const HTTP_ERROR_TAG = "__psHttpError";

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
    if (val.body && typeof val.body.cancel === "function") {
      val.body.cancel().catch(() => {});
    }
    const msg = `Server function returned HTTP ${val.status} ${val.statusText}`.trim();
    const err = new Error(msg);
    err[HTTP_ERROR_TAG] = { status: val.status, message: msg };
    throw err;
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

export function serverFnUrl(fn) {
  return fn && typeof fn.url === "string" ? fn.url : "";
}

export const rawServerFnUrl = serverFnUrl;

export function invokeServerFn_(fn, data, opts) {
  const payload = { data };
  if (opts && opts.signal !== undefined) payload.signal = opts.signal;
  if (opts && opts.headers !== undefined) payload.headers = opts.headers;
  return runChecked(fn(payload));
}

export function invokeRawServerFn_(fn, data, opts) {
  const payload = { data };
  if (opts && opts.signal !== undefined) payload.signal = opts.signal;
  if (opts && opts.headers !== undefined) payload.headers = opts.headers;
  return (async () => {
    try {
      const res = await fn(payload);
      if (isRedirect(res) || isNotFound(res)) return wrapRouterSignal(res);
      if (res instanceof Response && res.headers.get("x-tss-raw") === "thrown") {
        return wrapRouterSignal(res);
      }
      return res;
    } catch (err) {
      wrapRouterSignal(err);
      throw err;
    }
  })();
}

// Thin wrapper around `@tanstack/react-start`'s `useServerFn`:
// Lets TanStack Start perform redirect navigation using its own router internals,
// while throwing a tagged redirect signal so PureScript returns `Left (RedirectError raw)`
// instead of passing `undefined` into `fromWire`.
export function useServerFnSafe_(serverFn) {
  const redirectsByArgRef = React.useRef(null);
  if (!redirectsByArgRef.current) redirectsByArgRef.current = new WeakMap();
  const lastRedirectRef = React.useRef(null);

  const intercepted = React.useCallback(
    async (...args) => {
      const key = args[0] && typeof args[0] === "object" ? args[0] : null;
      if (key) redirectsByArgRef.current.delete(key);
      else lastRedirectRef.current = null;
      try {
        const res = await serverFn(...args);
        if (isRedirect(res)) {
          if (key) redirectsByArgRef.current.set(key, res);
          else lastRedirectRef.current = res;
          throw res;
        }
        if (isNotFound(res)) throw res;
        return res;
      } catch (err) {
        if (isRedirect(err)) {
          if (key) redirectsByArgRef.current.set(key, err);
          else lastRedirectRef.current = err;
        }
        throw err;
      }
    },
    [serverFn]
  );

  const upstream = useTanStackServerFn(intercepted);

  return React.useCallback(
    async (...args) => {
      const key = args[0] && typeof args[0] === "object" ? args[0] : null;
      try {
        const res = await upstream(...args);
        const redir = key ? redirectsByArgRef.current.get(key) : lastRedirectRef.current;
        if (redir) {
          if (key) redirectsByArgRef.current.delete(key);
          else lastRedirectRef.current = null;
          wrapRouterSignal(redir);
        }
        return res;
      } catch (err) {
        if (key) redirectsByArgRef.current.delete(key);
        else lastRedirectRef.current = null;
        if (isNotFound(err)) wrapRouterSignal(err);
        throw err;
      }
    },
    [upstream]
  );
}

export const useRawServerFnSafe_ = useServerFnSafe_;

export function useMemo1_(fn, dep) {
  return React.useMemo(() => fn(dep), [dep]);
}

export function refEq_(a) {
  return (b) => a === b;
}

export function checkFormData_(mkLeft) {
  return (mkRight) => (raw) =>
    typeof FormData !== "undefined" && raw instanceof FormData
      ? mkRight(raw)
      : mkLeft("Expected FormData");
}

const VALIDATION_PREFIX = "__PS_VALIDATION_ERROR__:";
const VALIDATION_ERROR_TAG = Symbol.for("purescript-tanstack-start/validation-error");
const PUBLIC_ERRORS_KEY = Symbol.for("purescript-tanstack-start/public-errors");
const publicErrors = (globalThis[PUBLIC_ERRORS_KEY] ??= new WeakSet());

export function throwValidationError_(msg) {
  const err = new Error(VALIDATION_PREFIX + msg);
  err.name = "ValidationError";
  err[VALIDATION_ERROR_TAG] = true;
  err[Symbol.for("purescript-tanstack-start/public-error")] = true;
  publicErrors.add(err);
  throw err;
}

export function classifyError_(mkValidation, mkHttp, mkServer, mkRedirect, notFoundErr, err) {
  if (err && err[REDIRECT_TAG]) {
    return mkRedirect(err[REDIRECT_TAG]);
  }
  if (err && err[NOT_FOUND_TAG]) {
    return notFoundErr;
  }
  if (err && err[HTTP_ERROR_TAG]) {
    return mkHttp(err[HTTP_ERROR_TAG].status)(err[HTTP_ERROR_TAG].message);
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
  if (err && err[VALIDATION_ERROR_TAG]) {
    return mkValidation(msg);
  }
  return mkServer(msg);
}
