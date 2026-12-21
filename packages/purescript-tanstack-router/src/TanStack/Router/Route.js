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

export function throwNotFound() {
  throw notFound();
}

export function makeRouteOptions_(spec) {
  return spec;
}

export function makeRouteView_(view) {
  return view;
}
