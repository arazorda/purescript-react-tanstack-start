import { createRouter } from "@tanstack/react-router";
import { routeTree } from "../.tanstack-purs/routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    defaultPreload: "intent",
    scrollRestoration: true,
  });
}
