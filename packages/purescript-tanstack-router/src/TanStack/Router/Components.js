import * as React from "react";
import {
  Outlet,
  HeadContent,
  Scripts,
  Link,
  ClientOnly,
  Await,
} from "@tanstack/react-router";

export const outlet = React.createElement(Outlet, null);
export const headContent = React.createElement(HeadContent, null);
export const scripts = React.createElement(Scripts, null);

export const linkComponent = Link;

function ClientOnlyInner({ render }) {
  return render();
}

export function runClientRender_(eff) {
  return eff();
}

export function clientOnly_({ fallback, render }) {
  return React.createElement(
    ClientOnly,
    { fallback },
    React.createElement(ClientOnlyInner, { render })
  );
}

export function await_({ promise, fallback, decode, children }) {
  return React.createElement(Await, {
    promise,
    fallback,
    children: (raw) => children(decode(raw)),
  });
}

export function normalizeLinkAttrs_(toRaw) {
  return (attrs) => {
    if (!attrs || attrs.preload === undefined) return attrs;
    return Object.assign({}, attrs, { preload: toRaw(attrs.preload) });
  };
}
