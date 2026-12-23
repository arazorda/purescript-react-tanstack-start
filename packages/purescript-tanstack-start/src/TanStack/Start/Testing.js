import { isNotFound, isRedirect } from "@tanstack/react-router";
import {
  createServerEntry,
  getResponseHeaders,
  getResponseStatus,
} from "@tanstack/react-start/server";

const API_METHODS = [
  ["get", "GET"],
  ["post", "POST"],
  ["put", "PUT"],
  ["patch", "PATCH"],
  ["delete", "DELETE"],
  ["head", "HEAD"],
  ["options", "OPTIONS"],
];

export function mkTestRequest_(opts) {
  const init = {
    method: opts.method,
    headers: opts.headers,
  };
  if (opts.body != null && opts.method !== "GET" && opts.method !== "HEAD") {
    init.body = opts.body;
  }
  return new Request(opts.url, init);
}

export function mkTestBytesRequest_(opts) {
  const init = {
    method: opts.method,
    headers: opts.headers,
  };
  if (opts.method !== "GET" && opts.method !== "HEAD") {
    init.body = opts.body;
  }
  return new Request(opts.url, init);
}

export function applyEnvOverrides_(overrides) {
  const snapshot = [];
  for (const key of Object.keys(overrides)) {
    const hadOwn = Object.prototype.hasOwnProperty.call(process.env, key);
    snapshot.push([key, hadOwn, hadOwn ? process.env[key] : undefined]);
    const nextVal = overrides[key];
    if (nextVal == null) {
      delete process.env[key];
    } else {
      process.env[key] = nextVal;
    }
  }
  return snapshot;
}

export function restoreEnvSnapshot_(snapshot) {
  for (let i = snapshot.length - 1; i >= 0; i--) {
    const [key, hadOwn, prevVal] = snapshot[i];
    if (hadOwn) {
      process.env[key] = prevVal;
    } else {
      delete process.env[key];
    }
  }
}

function reconcileHelperResponse(res) {
  const helperHeaders = getResponseHeaders();
  const helperStatus = getResponseStatus();
  const mergedHeaders = new Headers(res.headers);
  let headersChanged = false;
  if (helperHeaders && typeof helperHeaders.forEach === "function") {
    const setCookies =
      typeof helperHeaders.getSetCookie === "function"
        ? helperHeaders.getSetCookie()
        : [];
    helperHeaders.forEach((value, name) => {
      if (name.toLowerCase() !== "set-cookie") {
        mergedHeaders.set(name, value);
        headersChanged = true;
      }
    });
    for (const cookie of setCookies) {
      mergedHeaders.append("set-cookie", cookie);
      headersChanged = true;
    }
  }
  const status = helperStatus !== 200 ? helperStatus : res.status;
  const statusChanged = status !== res.status;
  if (!headersChanged && !statusChanged) return res;
  const body = status === 204 || status === 205 || status === 304 ? null : res.body;
  if (body === null && res.body) {
    res.body.cancel().catch(() => {});
  }
  return new Response(body, {
    status,
    statusText: res.statusText,
    headers: mergedHeaders,
  });
}

export function runWithStartRequest_(request, runAction) {
  let result;
  let thrown;
  let hasError = false;
  const entry = createServerEntry({
    fetch: async () => {
      try {
        result = await runAction();
      } catch (err) {
        thrown = err;
        hasError = true;
      }
      return new Response(null, { status: 204 });
    },
  });
  return entry.fetch(request).then(() => {
    if (hasError) throw thrown;
    return result;
  });
}

export function runApiHandlerInScope_(request, runHandler) {
  let thrown;
  let hasError = false;
  const entry = createServerEntry({
    fetch: async () => {
      let res;
      try {
        res = await runHandler();
      } catch (err) {
        thrown = err;
        hasError = true;
        return new Response(null, { status: 500 });
      }
      return reconcileHelperResponse(res);
    },
  });
  return entry.fetch(request).then((res) => {
    if (hasError) throw thrown;
    return res;
  });
}

export function runApiRouteInScope_(spec, params, request, initialContext) {
  const methodUpper = (request && request.method ? String(request.method) : "GET").toUpperCase();
  const psKey = methodUpper.toLowerCase();
  const handler =
    methodUpper === "HEAD"
      ? (spec && typeof spec.head === "function" ? spec.head : spec && typeof spec.get === "function" ? spec.get : null)
      : spec && typeof spec[psKey] === "function"
        ? spec[psKey]
        : null;

  let thrown;
  let hasError = false;
  const pathname = new URL(request.url, "http://localhost").pathname;
  const middlewares = Array.isArray(spec.middleware) ? spec.middleware : [];

  const entry = createServerEntry({
    fetch: async () => {
      const runStep = async (idx, ctx) => {
        if (idx >= middlewares.length) {
          if (!handler) {
            const allow = API_METHODS.filter(([k]) => spec && typeof spec[k] === "function")
              .map(([, m]) => m)
              .join(", ");
            const response = new Response(null, {
              status: 405,
              headers: allow ? { Allow: allow } : {},
            });
            return { response, context: ctx, request, pathname };
          }
          const response = await handler({
            params: params ?? {},
            request,
            context: ctx,
          })();
          return { response, context: ctx, request, pathname };
        }
        const mw = middlewares[idx];
        const serverFn = mw && mw.options && typeof mw.options.server === "function" ? mw.options.server : null;
        if (!serverFn) {
          throw new Error(
            "runTestApiRoute: middleware in CompiledApiRouteSpec must be compiled with vite-plugin-purescript-start."
          );
        }
        const mwRes = await serverFn({
          request,
          pathname,
          handlerType: "router",
          context: ctx,
          next: async (opts) =>
            runStep(idx + 1, {
              ...ctx,
              ...(opts && opts.context ? opts.context : {}),
            }),
        });
        if (mwRes instanceof Response) {
          return { response: mwRes, context: ctx, request, pathname };
        }
        return mwRes;
      };

      let res;
      try {
        const finalResult = await runStep(0, { ...(initialContext ?? {}) });
        res = finalResult instanceof Response ? finalResult : finalResult && finalResult.response;
        if (!(res instanceof Response)) {
          throw new Error("runTestApiRoute: handler did not produce a Response.");
        }
      } catch (err) {
        if (isRedirect(err) && err instanceof Response) {
          res = err;
        } else if (isNotFound(err)) {
          res = new Response(JSON.stringify(err), {
            status: 404,
            headers: { "content-type": "application/json" },
          });
        } else {
          thrown = err;
          hasError = true;
          return new Response(null, { status: 500 });
        }
      }
      const reconciled = reconcileHelperResponse(res);
      if (methodUpper === "HEAD" && reconciled.body) {
        reconciled.body.cancel().catch(() => {});
        return new Response(null, {
          status: reconciled.status,
          statusText: reconciled.statusText,
          headers: reconciled.headers,
        });
      }
      return reconciled;
    },
  });

  return entry.fetch(request).then((res) => {
    if (hasError) throw thrown;
    return res;
  });
}
