import * as React from "react";
import {
  Outlet,
  HeadContent,
  Scripts,
  ScriptOnce,
  Link,
  ClientOnly,
  Await,
} from "@tanstack/react-router";

export const outlet = React.createElement(Outlet, null);
export const headContent = React.createElement(HeadContent, null);
export const scripts = React.createElement(Scripts, null);

export function scriptOnce_(code) {
  return React.createElement(ScriptOnce, { children: code });
}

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

function expandAriaData(obj, reuseIfClean) {
  if (!obj || typeof obj !== "object") return obj;
  if (reuseIfClean && !("_aria" in obj) && !("_data" in obj)) return obj;
  const out = {};
  for (const k in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
    const v = obj[k];
    if (k === "_aria" && v && typeof v === "object") {
      for (const ak in v) {
        if (Object.prototype.hasOwnProperty.call(v, ak)) out[`aria-${ak}`] = v[ak];
      }
    } else if (k === "_data" && v && typeof v === "object") {
      for (const dk in v) {
        if (Object.prototype.hasOwnProperty.call(v, dk)) out[`data-${dk}`] = v[dk];
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function linkProps_(encoders, props) {
  const encoded = expandAriaData(props, false);
  if ("search" in props && "updateSearch" in props) {
    throw new Error("linkWith: pass either `search` or `updateSearch`, not both.");
  }
  if ("search" in props) {
    encoded.search = encoders.serializeSearch(props.search);
  } else if ("updateSearch" in props) {
    const updater = props.updateSearch;
    delete encoded.updateSearch;
    encoded.search = (prev) => encoders.serializeSearch(updater(encoders.parseSearch(prev)));
  }
  if ("preload" in props) {
    encoded.preload = encoders.preload(props.preload);
  }
  if ("activeProps" in props && props.activeProps) {
    encoded.activeProps = expandAriaData(props.activeProps, true);
  }
  if ("inactiveProps" in props && props.inactiveProps) {
    encoded.inactiveProps = expandAriaData(props.inactiveProps, true);
  }
  return encoded;
}
