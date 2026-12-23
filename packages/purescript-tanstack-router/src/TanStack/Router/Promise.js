export function promise_(f) {
  return () =>
    new Promise((resolve, reject) => {
      const succ = (s) => () => resolve(s);
      const fail = (e) => () => reject(e);
      try {
        f(succ)(fail)();
      } catch (e) {
        reject(e);
      }
    });
}

export function then_(promise) {
  return (onErr) => (onOk) => () => {
    promise.then(
      (v) => onOk(v)(),
      (e) => onErr(e)()
    );
  };
}

export function coerceError_(err) {
  if (err instanceof Error || Object.prototype.toString.call(err) === "[object Error]") {
    return err;
  }
  if (typeof err === "string") {
    return new Error(err);
  }
  return new Error("Promise failed, couldn't extract JS Error or String");
}
