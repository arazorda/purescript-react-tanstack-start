const isPublic = Symbol.for("purescript-tanstack-start/public-error");
const PUBLIC_ERRORS_KEY = Symbol.for("purescript-tanstack-start/public-errors");
const publicErrors = (globalThis[PUBLIC_ERRORS_KEY] ??= new WeakSet());

function isMarkedPublic(error) {
  return Boolean(error && (publicErrors.has(error) || error[isPublic]));
}

function markPublic(error) {
  if (error && (typeof error === "object" || typeof error === "function")) {
    publicErrors.add(error);
  }
  return error;
}

export function hideErrors(promise) {
  return promise.catch((error) => {
    // A redirect or a not-found signal isn't an `Error`.
    if (!(error instanceof Error) || isMarkedPublic(error)) throw error;
    console.error(error);
    if (import.meta.env?.DEV) throw markPublic(error);
    throw markPublic(new Error("Server error. The server log has the details."));
  });
}
