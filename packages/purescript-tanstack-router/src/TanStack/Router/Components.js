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

export function linkProps_(encoders, props) {
  const encoded = { ...props };
  for (const name in encoders) if (name in props) encoded[name] = encoders[name](props[name]);
  return encoded;
}
