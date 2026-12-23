import { isRedirect } from "@tanstack/react-router";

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

function tagThrownResponse(res) {
  if (res.headers.has("x-tss-raw")) return res;
  try {
    res.headers.set("x-tss-raw", "thrown");
    return res;
  } catch (err) {
    if (err instanceof TypeError) {
      const headers = new Headers(res.headers);
      headers.set("x-tss-raw", "thrown");
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    }
    throw err;
  }
}

export function markServerFnShortCircuit_(isServerFn) {
  return (promise) => {
    if (!isServerFn) return promise;
    return promise.then((res) => {
      if (!(res instanceof Response) || isRedirect(res)) return res;
      return tagThrownResponse(res);
    });
  };
}

// Inside TanStack Start's `executeMiddleware` (used by function middleware and lifted
// request middleware), *returning* a `Response` puts it in `res.result` and overwrites
// `x-tss-raw` with `"true"` (treating it as a successful raw response!). Throwing the
// tagged `Response` instead preserves `x-tss-raw: thrown` for both `ServerFn` and `RawServerFn`.
export function throwServerFnShortCircuit_(promise) {
  return promise.then((res) => {
    if (!(res instanceof Response) || isRedirect(res)) return res;
    throw tagThrownResponse(res);
  });
}

export function responseAsNextResult_(webRes) {
  return webRes;
}

export function nextResultStatus_(res) {
  return res && res.response && typeof res.response.status === "number"
    ? res.response.status
    : 0;
}

export function nextResultHeader_(name, res) {
  if (!res || !res.response || !res.response.headers || typeof res.response.headers.get !== "function") {
    return null;
  }
  return res.response.headers.get(name) ?? null;
}

function mutateNextResultHeader(res, op, name, value) {
  if (!res || !res.response || !res.response.headers || typeof res.response.headers[op] !== "function") {
    return;
  }
  try {
    res.response.headers[op](name, value);
  } catch (err) {
    if (err instanceof TypeError) {
      const headers = new Headers(res.response.headers);
      headers[op](name, value);
      res.response = new Response(res.response.body, {
        status: res.response.status,
        statusText: res.response.statusText,
        headers,
      });
    } else {
      throw err;
    }
  }
}

export function setNextResultHeader_(name, value, res) {
  mutateNextResultHeader(res, "set", name, value);
}

export function appendNextResultHeader_(name, value, res) {
  mutateNextResultHeader(res, "append", name, value);
}

export function withServerMiddleware_(middleware) {
  return (route) => ({ ...route, serverMiddleware: middleware });
}

export function notRewritten(name) {
  throw new Error(`${name} only works in a build with vite-plugin-purescript-start.`);
}
