const isPublic = Symbol.for("purescript-tanstack-start/public-error");

export function hideErrors(promise) {
  return promise.catch((error) => {
    // A redirect or a not-found signal isn't an `Error`.
    if (!(error instanceof Error) || error[isPublic]) throw error;
    console.error(error);
    if (import.meta.env?.DEV) throw Object.assign(error, { [isPublic]: true });
    throw Object.assign(new Error("Server error. The server log has the details."), { [isPublic]: true });
  });
}
