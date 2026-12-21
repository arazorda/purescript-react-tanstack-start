import * as ReactStart from "@tanstack/react-start";

// Dynamic property access avoids `@tanstack/start-plugin-core` scanning this library
// fallback file; user call sites are rewritten inline by `vite-plugin-purescript-start`.
const mkMiddleware = ReactStart["create" + "Middleware"];

export function responseAsNextResult_(webRes) {
  return webRes;
}

export function createFunctionMiddleware_(spec) {
  return mkMiddleware({ type: "function" }).server(async ({ next, context }) => {
    return spec.server({
      context: context ?? {},
      next: (addedCtx) => () => next({ context: addedCtx }),
    })();
  });
}

export function createRequestMiddleware_(spec) {
  return mkMiddleware({ type: "request" }).server(async ({ next, context }) => {
    return spec.server({
      context: context ?? {},
      next: (addedCtx) => () => next({ context: addedCtx }),
    })();
  });
}
