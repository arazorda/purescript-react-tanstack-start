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

export function serverFnUrl(fn) {
  return fn && typeof fn.url === "string" ? fn.url : "";
}

export const rawServerFnUrl = serverFnUrl;

async function invoke(fn, data, opts, raw) {
  const payload = { data };
  if (opts?.signal !== undefined) payload.signal = opts.signal;
  if (opts?.headers !== undefined) payload.headers = opts.headers;
  let res;
  try {
    res = await fn(payload);
  } catch (err) {
    wrapRouterSignal(err);
    throw err;
  }
  if (raw && res instanceof Response && !isRedirect(res) && res.headers.get("x-tss-raw") !== "thrown") {
    return res;
  }
  return wrapRouterSignal(res);
}

export const invokeServerFn_ = (fn, data, opts) => invoke(fn, data, opts, false);
export const invokeRawServerFn_ = (fn, data, opts) => invoke(fn, data, opts, true);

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

const VALIDATION_ERROR_TAG = Symbol.for("purescript-tanstack-start/validation-error");
const PUBLIC_ERRORS_KEY = Symbol.for("purescript-tanstack-start/public-errors");
const publicErrors = (globalThis[PUBLIC_ERRORS_KEY] ??= new WeakSet());

export function throwTaggedError_(msg) {
  const err = new Error(msg);
  err.name = "ValidationError";
  err[VALIDATION_ERROR_TAG] = true;
  err[Symbol.for("purescript-tanstack-start/public-error")] = true;
  publicErrors.add(err);
  throw err;
}

export function errorInfo_(err) {
  return {
    redirect: err?.[REDIRECT_TAG] ?? (isRedirect(err) ? err : null),
    notFound: Boolean(err?.[NOT_FOUND_TAG] || isNotFound(err)),
    http: err?.[HTTP_ERROR_TAG] ?? null,
    validation: Boolean(err?.[VALIDATION_ERROR_TAG]),
    message: String(err?.message ?? err),
  };
}
