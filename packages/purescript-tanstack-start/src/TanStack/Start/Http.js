import { RawStream } from "@tanstack/react-start";

export const nullBody_ = null;

export function toWebResponse_(res) {
  // 204 / 205 / 304 responses must have a null body per the Fetch spec
  const body = res.status === 204 || res.status === 205 || res.status === 304 ? null : res.body;
  const headers = new Headers();
  for (let i = 0; i < res.headers.length; i++) {
    headers.append(res.headers[i].name, res.headers[i].value);
  }
  return new Response(body, {
    status: res.status,
    headers,
  });
}

export function jsonStringify_(val) {
  return JSON.stringify(val);
}

export function rawStream(stream) {
  return new RawStream(stream, { hint: "binary" });
}

export function rawTextStream(stream) {
  return new RawStream(stream, { hint: "text" });
}

export function unwrapRawStream(rs) {
  // On the client, TanStack deserializes RawStream directly into a ReadableStream<Uint8Array>;
  // on the server (before serialization), it is a RawStream wrapper with a `.stream` property.
  return rs && typeof rs.getReader === "function" ? rs : rs.stream;
}

function headersToObject(headers) {
  const out = {};
  if (headers && typeof headers.forEach === "function") {
    headers.forEach((v, k) => {
      if (k === "__proto__") {
        Object.defineProperty(out, k, {
          value: v,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else {
        out[k] = v;
      }
    });
  }
  return out;
}

export function apiRequestMethod_(req) {
  return req && req.method ? String(req.method) : "GET";
}

export function apiRequestUrl_(req) {
  return req && req.url ? String(req.url) : "";
}

export function apiRequestHeader_(name, req) {
  if (!req || !req.headers || typeof req.headers.get !== "function") return null;
  return req.headers.get(name) ?? null;
}

export function apiRequestHeaders_(req) {
  return headersToObject(req && req.headers);
}

export function apiRequestSignal_(req) {
  return req && req.signal ? req.signal : new AbortController().signal;
}

export function apiRequestSearchParam_(name, req) {
  if (!req || !req.url) return null;
  try {
    return new URL(req.url, "http://localhost").searchParams.get(name);
  } catch {
    return null;
  }
}

export function apiRequestBodyStream_(req) {
  return req && req.body ? req.body : null;
}

export function webResponseStatus_(res) {
  return res && typeof res.status === "number" ? res.status : 0;
}

export function webResponseOk_(res) {
  return Boolean(res && res.ok);
}

export function webResponseHeader_(name, res) {
  if (!res || !res.headers || typeof res.headers.get !== "function") return null;
  return res.headers.get(name) ?? null;
}

export function webResponseHeaders_(res) {
  return headersToObject(res && res.headers);
}

export function readWebResponseText_(res) {
  return res.text();
}

export function readWebResponseBytes_(res) {
  return res.arrayBuffer().then((buf) => new Uint8Array(buf));
}

export function webResponseBodyStream_(res) {
  return res && res.body ? res.body : null;
}
