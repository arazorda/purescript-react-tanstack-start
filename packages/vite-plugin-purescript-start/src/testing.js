import { redirect } from "@tanstack/react-router";
import { createClientRpc } from "@tanstack/react-start/client-rpc";

/**
 * Fetch an SSR page or API route against a built TanStack Start server handler
 * (`dist/server/server.js`).
 */
export function fetchApp(serverHandler, pathname, init = {}) {
  const defaultOrigin = init.origin ?? "http://localhost:3000";
  const url =
    pathname.startsWith("http://") || pathname.startsWith("https://")
      ? pathname
      : new URL(pathname, defaultOrigin).toString();
  const origin = init.origin ?? new URL(url).origin;
  const headers = new Headers(init.headers);
  if (!headers.has("origin")) headers.set("origin", origin);
  if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
  return serverHandler.fetch(new Request(url, { ...init, headers }));
}

/**
 * Create an HTTP RPC test client for a compiled TanStack Start server function
 * against `dist/server/server.js`, delegating framing, seroval, FormData, RawStream,
 * redirect, and notFound decoding to `@tanstack/react-start/client-rpc`.
 */
export async function createRpcTestClient(serverHandler, rpcHandlerOrPath, methodOrOpts, maybeOpts) {
  const rpcPath = typeof rpcHandlerOrPath === "string" ? rpcHandlerOrPath : rpcHandlerOrPath?.url;
  if (!rpcPath || typeof rpcPath !== "string") {
    throw new Error("createRpcTestClient requires an RPC path string or a compiled handler with `.url`.");
  }
  const method = typeof methodOrOpts === "string" ? methodOrOpts : rpcHandlerOrPath.method ?? "GET";
  const opts = (typeof methodOrOpts === "object" && methodOrOpts !== null ? methodOrOpts : maybeOpts) ?? {};
  const origin = opts.origin ?? "http://localhost:3000";

  // Delegate all RPC serialization, binary frame decoding, RawStream, redirect, and notFound
  // handling to TanStack Start's own `createClientRpc` / `serverFnFetcher` via a custom `fetch`.
  const clientRpc = createClientRpc("");
  const startStorageKey = Symbol.for("tanstack-start:start-storage-context");

  return async (callOpts = {}) => {
    const headers = new Headers(opts.headers);
    if (callOpts.headers) {
      new Headers(callOpts.headers).forEach((v, k) => headers.set(k, v));
    }
    if (!headers.has("origin")) headers.set("origin", origin);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");

    const customFetch = async (rawUrl, init = {}) => {
      const qIdx = rawUrl.indexOf("?");
      const query = qIdx === -1 ? "" : rawUrl.slice(qIdx + 1);
      const sep = rpcPath.includes("?") ? "&" : "?";
      const targetUrl = query ? `${origin}${rpcPath}${sep}${query}` : `${origin}${rpcPath}`;
      const res = await serverHandler.fetch(new Request(targetUrl, init));
      // Surface HTTP status code clearly on non-JSON error responses (e.g. 403 CSRF)
      const rawHeader = res.headers.get("x-tss-raw");
      const contentType = res.headers.get("content-type") ?? "";
      if (
        !res.ok &&
        rawHeader !== "true" &&
        rawHeader !== "thrown" &&
        !res.headers.get("x-tss-serialized") &&
        !contentType.includes("application/json") &&
        !contentType.includes("application/x-tss-framed")
      ) {
        const body = await res.text().catch(() => "");
        const err = new Error(
          `Server function HTTP ${res.status} ${res.statusText}${body ? `: ${body}` : ""}`.trim()
        );
        err.status = res.status;
        err.response = res;
        throw err;
      }
      return res;
    };

    const invoke = () =>
      clientRpc({
        method,
        data: callOpts.data,
        headers,
        signal: callOpts.signal,
        fetch: customFetch,
      });
    // In Node (Vitest), `createClientRpc` / `getDefaultSerovalPlugins` check Start's
    // AsyncLocalStorage for `startOptions`. Provide an empty client-side scope when absent.
    const storage = globalThis[startStorageKey];
    const res = await (storage && !storage.getStore() ? storage.run({ startOptions: undefined }, invoke) : invoke());
    if (res && typeof res === "object" && "error" in res) {
      const err = res.error;
      if (err !== null && typeof err === "object" && err.isSerializedRedirect) {
        throw redirect(err);
      }
      throw err;
    }
    return res && typeof res === "object" && "result" in res ? res.result : res;
  };
}
