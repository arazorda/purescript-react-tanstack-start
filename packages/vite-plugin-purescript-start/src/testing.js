import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { isNotFound, isRedirect, redirect } from "@tanstack/react-router";
import { defaultSerovalDeserializerPlugins } from "@tanstack/react-start";

async function loadSeroval() {
  try {
    return await import("seroval");
  } catch {
    const req = createRequire(import.meta.url);
    const startPkg = req.resolve("@tanstack/react-start/package.json");
    const fromStart = createRequire(startPkg);
    const clientCorePkg = fromStart.resolve("@tanstack/start-client-core/package.json");
    const fromClientCore = createRequire(clientCorePkg);
    const serovalEntry = fromClientCore.resolve("seroval");
    return import(pathToFileURL(serovalEntry).href);
  }
}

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
 * against `dist/server/server.js`, handling CSRF headers and seroval framing.
 */
export async function createRpcTestClient(serverHandler, rpcHandlerOrPath, methodOrOpts, maybeOpts) {
  const rpcPath = typeof rpcHandlerOrPath === "string" ? rpcHandlerOrPath : rpcHandlerOrPath?.url;
  if (!rpcPath || typeof rpcPath !== "string") {
    throw new Error("createRpcTestClient requires an RPC path string or a compiled handler with `.url`.");
  }
  const method = typeof methodOrOpts === "string" ? methodOrOpts : rpcHandlerOrPath.method ?? "GET";
  const opts = (typeof methodOrOpts === "object" && methodOrOpts !== null ? methodOrOpts : maybeOpts) ?? {};
  const origin = opts.origin ?? "http://localhost:3000";
  const { toJSONAsync, fromCrossJSON, createPlugin } = await loadSeroval();

  async function decodeFramedResponse(res) {
    const buf = new Uint8Array(await res.arrayBuffer());
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const decoder = new TextDecoder();
    const streams = new Map();
    const ensureStream = (id) => {
      let entry = streams.get(id);
      if (!entry) {
        let ctrl;
        const stream = new ReadableStream({ start(c) { ctrl = c; } });
        entry = { stream, ctrl, closed: false };
        streams.set(id, entry);
      }
      return entry;
    };

    const jsonRecords = [];
    let offset = 0;
    while (offset + 9 <= buf.byteLength) {
      const type = view.getUint8(offset);
      const streamId = view.getUint32(offset + 1, false);
      const length = view.getUint32(offset + 5, false);
      offset += 9;
      if (offset + length > buf.byteLength) {
        throw new Error(`Truncated framed response: expected ${length} payload bytes, got ${buf.byteLength - offset}`);
      }
      const payload = buf.subarray(offset, offset + length);
      offset += length;
      if (type === 0) {
        jsonRecords.push(decoder.decode(payload));
      } else if (type === 1) {
        const entry = ensureStream(streamId);
        if (!entry.closed) entry.ctrl.enqueue(payload.slice());
      } else if (type === 2) {
        const entry = ensureStream(streamId);
        if (!entry.closed) {
          entry.closed = true;
          entry.ctrl.close();
        }
      } else if (type === 3) {
        const entry = ensureStream(streamId);
        if (!entry.closed) {
          entry.closed = true;
          entry.ctrl.error(new Error(decoder.decode(payload)));
        }
      }
    }
    if (offset !== buf.byteLength) {
      throw new Error(`Truncated framed response header: ${buf.byteLength - offset} trailing bytes`);
    }
    for (const entry of streams.values()) {
      if (!entry.closed) {
        entry.closed = true;
        entry.ctrl.close();
      }
    }

    const rawStreamPlugin = createPlugin({
      tag: "tss/RawStream",
      test: () => false,
      parse: {},
      serialize: undefined,
      deserialize(node, ctx) {
        return ensureStream(ctx.deserialize(node.streamId)).stream;
      },
    });
    const refs = new Map();
    const plugins = [rawStreamPlugin, ...defaultSerovalDeserializerPlugins];
    let first;
    for (let i = 0; i < jsonRecords.length; i++) {
      const val = fromCrossJSON(JSON.parse(jsonRecords[i]), { refs, plugins });
      if (i === 0) first = val;
    }
    if (!res.ok || (first && typeof first === "object" && "error" in first)) {
      throw first?.error ?? new Error("Framed server function failed");
    }
    return first && typeof first === "object" && "result" in first ? first.result : first;
  }

  return async (callOpts = {}) => {
    const headers = new Headers(opts.headers);
    if (callOpts.headers) {
      new Headers(callOpts.headers).forEach((v, k) => headers.set(k, v));
    }
    headers.set("x-tsr-serverfn", "true");
    headers.set("accept", "application/x-tss-framed, application/json");
    if (!headers.has("origin")) headers.set("origin", origin);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");

    const reqInit = callOpts.signal !== undefined ? { signal: callOpts.signal } : {};
    let req;
    if (method === "POST" && callOpts.data instanceof FormData) {
      req = new Request(`${origin}${rpcPath}`, {
        ...reqInit,
        method: "POST",
        headers,
        body: callOpts.data,
      });
    } else {
      const payload = await toJSONAsync({ data: callOpts.data });
      if (method === "POST") {
        headers.set("content-type", "application/json");
        req = new Request(`${origin}${rpcPath}`, {
          ...reqInit,
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
      } else {
        const sep = rpcPath.includes("?") ? "&" : "?";
        const url = `${origin}${rpcPath}${sep}payload=${encodeURIComponent(JSON.stringify(payload))}`;
        req = new Request(url, { ...reqInit, method: "GET", headers });
      }
    }

    const res = await serverHandler.fetch(req);
    const rawHeader = res.headers.get("x-tss-raw");
    if (rawHeader === "true") {
      return res;
    }
    if (rawHeader === "thrown") {
      throw res;
    }
    if (isRedirect(res)) {
      throw res;
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/x-tss-framed")) {
      return decodeFramedResponse(res);
    }
    if (!contentType.includes("application/json")) {
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const err = new Error(`Server function HTTP ${res.status} ${res.statusText}${body ? `: ${body}` : ""}`.trim());
        err.status = res.status;
        err.response = res;
        throw err;
      }
      return res;
    }

    const json = await res.json();
    const isSerialized = Boolean(res.headers.get("x-tss-serialized"));
    const decoded = isSerialized
      ? fromCrossJSON(json, { plugins: defaultSerovalDeserializerPlugins })
      : json;
    if (!isSerialized) {
      if (decoded !== null && typeof decoded === "object" && decoded.isSerializedRedirect) {
        throw redirect(decoded);
      }
      if (isNotFound(decoded)) throw decoded;
    }
    if (!res.ok || (decoded && typeof decoded === "object" && "error" in decoded)) {
      throw decoded?.error ?? new Error(JSON.stringify(json));
    }
    return decoded && typeof decoded === "object" && "result" in decoded
      ? decoded.result
      : decoded;
  };
}
