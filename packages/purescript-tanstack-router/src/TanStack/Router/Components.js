import * as React from "react";
import {
  Outlet,
  HeadContent,
  Scripts,
  Link,
} from "@tanstack/react-router";

export const outlet = React.createElement(Outlet, null);
export const headContent = React.createElement(HeadContent, null);
export const scripts = React.createElement(Scripts, null);

export const linkComponent = Link;

export function normalizeLinkAttrs_(toRaw) {
  return (attrs) => {
    if (!attrs || attrs.preload === undefined) return attrs;
    return Object.assign({}, attrs, { preload: toRaw(attrs.preload) });
  };
}
