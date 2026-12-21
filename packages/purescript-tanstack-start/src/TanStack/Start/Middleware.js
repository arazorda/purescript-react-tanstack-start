import * as ReactStart from "@tanstack/react-start";

// Dynamic property access avoids `@tanstack/start-plugin-core` scanning this library
// fallback file; user call sites are rewritten inline by `vite-plugin-purescript-start`.
const mkMiddleware = ReactStart["create" + "Middleware"];

// Aff error handlers must receive an Error. TanStack needs the exact
// original rejection when it unwinds the middleware stack.
class NextRejection extends Error {}

export function nextError_(reason) {
  return reason instanceof Error
    ? reason
    : new NextRejection("Middleware continuation rejected", { cause: reason });
}

export function restoreNextError_(promise) {
  return promise.catch((error) => {
    throw error instanceof NextRejection ? error.cause : error;
  });
}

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
