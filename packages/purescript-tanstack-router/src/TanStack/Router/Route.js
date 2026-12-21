import { redirect, notFound } from "@tanstack/react-router";

export function throwRedirect(opts) {
  return () => {
    throw redirect(opts);
  };
}

export function throwNotFound() {
  throw notFound();
}

export function makeRouteOptions_(spec) {
  return spec;
}
