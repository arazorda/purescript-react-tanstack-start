import {
  createServerEntry,
  getResponseHeaders,
  getResponseStatus,
} from "@tanstack/react-start/server";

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
    },
  });
  return entry.fetch(request).then((res) => {
    if (hasError) throw thrown;
    return res;
  });
}
