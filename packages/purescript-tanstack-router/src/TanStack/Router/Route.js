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

export function throwNotFound() {
  throw notFound();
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

const Nothing = () => null;

export function clientOnce_(factory) {
  const component = once_(factory);
  return () => (typeof window === "undefined" ? Nothing : component());
}

export function withView_(route) {
  return (view) => ({ ...route, ...view });
}
