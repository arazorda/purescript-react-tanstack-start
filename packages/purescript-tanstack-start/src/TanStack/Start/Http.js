import { RawStream } from "@tanstack/react-start";

export const nullBody_ = null;

export function cancelStream_(stream) {
  stream.cancel().catch(() => {});
}

export function toWebResponse_({ body, status, headers }) {
  return new Response(body, { status, headers: headers.map(({ name, value }) => [name, value]) });
}

export const jsonStringify_ = (left) => (right) => (value) => {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? left("Expected JSON-serializable value") : right(json);
  } catch (error) {
    return left(String(error));
  }
};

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

export function isHttpsUrl_(url) {
  if (!url) return false;
  try {
    return new URL(url, "http://localhost").protocol === "https:";
  } catch {
    return false;
  }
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
  return Object.fromEntries(req.headers);
}

export function apiRequestSignal_(req) {
  return req && req.signal ? req.signal : new AbortController().signal;
}

export function apiRequestSearchParams_(name, req) {
  if (!req || !req.url) return [];
  try {
    return new URL(req.url, "http://localhost").searchParams.getAll(name);
  } catch {
    return [];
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

export const webResponseHeader_ = apiRequestHeader_;
export const webResponseHeaders_ = apiRequestHeaders_;

export function webResponseSetCookies_(res) {
  if (!res || !res.headers) return [];
  if (typeof res.headers.getSetCookie === "function") {
    return res.headers.getSetCookie();
  }
  const single = typeof res.headers.get === "function" ? res.headers.get("set-cookie") : null;
  return single ? [single] : [];
}

export function readWebResponseText_(res) {
  return res.text();
}

export function readWebResponseBytes_(res) {
  return res.arrayBuffer().then((buf) => new Uint8Array(buf));
}

export const webResponseBodyStream_ = apiRequestBodyStream_;
