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

export function notRewritten(name) {
  throw new Error(`${name} only works in a build with vite-plugin-purescript-start.`);
}
