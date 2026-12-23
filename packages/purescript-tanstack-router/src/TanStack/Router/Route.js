import * as React from "react";
import { redirect, notFound } from "@tanstack/react-router";

export function isAborted_(signal) {
  return Boolean(signal && signal.aborted);
}

export function onAbort_(signal, cb) {
  if (!signal || typeof signal.addEventListener !== "function") {
    return () => {};
  }
  const handler = () => cb();
  if (signal.aborted) {
    handler();
    return () => {};
  }
  signal.addEventListener("abort", handler, { once: true });
  return () => {
    signal.removeEventListener("abort", handler);
  };
}

export function throwRedirect(opts) {
  return () => {
    throw redirect(opts);
  };
}

export function throwRawRedirect(raw) {
  return () => {
    throw raw;
  };
}

// The language is part of the address. Without `reloadDocument` the browser would
// treat the address as an internal route and keep the current language.
export function documentRedirect_(href) {
  return redirect({ href, reloadDocument: true });
}

export function encodeRedirectOpts_(encoders) {
  return (opts) => {
    const out = { ...opts };
    if ("search" in opts && "updateSearch" in opts) {
      throw new Error("redirectWith: pass either `search` or `updateSearch`, not both.");
    }
    if ("search" in opts) {
      out.search = encoders.serializeSearch(opts.search);
    } else if ("updateSearch" in opts) {
      const updater = opts.updateSearch;
      delete out.updateSearch;
      out.search = (prev) => encoders.serializeSearch(updater(encoders.parseSearch(prev)));
    }
    return out;
  };
}

export function throwNotFound() {
  throw notFound();
}

export function throwNotFoundWith_(opts) {
  return () => {
    const payload = {};
    if (opts.routeId != null) payload.routeId = opts.routeId;
    if (opts.headers && Object.keys(opts.headers).length > 0) payload.headers = opts.headers;
    throw notFound(payload);
  };
}

export function errorMessage(err) {
  if (err && typeof err === "object" && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
}

export function makeRouteOptions_(spec) {
  return spec;
}

export function makeRouteView_(view) {
  return view;
}

export function once_(factory) {
  let Component;
  return () => (Component ??= factory());
}

export function wrapErrorComponent_(nothing) {
  return (just) => (factory) => {
    let Wrapped;
    return () => {
      if (!Wrapped) {
        const Inner = factory();
        Wrapped = function PureScriptErrorComponent(props) {
          return React.createElement(Inner, {
            error: props.error,
            componentStack: props.componentStack != null ? just(props.componentStack) : nothing,
            reset: props.reset,
          });
        };
      }
      return Wrapped;
    };
  };
}

const Nothing = () => null;

export function onClient_(factory) {
  return () => (typeof window === "undefined" ? Nothing : factory());
}

export function withView_(route) {
  return (view) => ({ ...route, ...view });
}

export function withShell_(shellComponent) {
  return (route) => (shellComponent == null ? route : { ...route, shellComponent });
}

const DEFAULT_BEFORE_LOAD = Symbol("purescript-tanstack-router/default-before-load");

export function markDefaultBeforeLoad_(fn) {
  fn[DEFAULT_BEFORE_LOAD] = true;
  return fn;
}

export function isDefaultBeforeLoad_(fn) {
  return Boolean(fn && fn[DEFAULT_BEFORE_LOAD] === true);
}
