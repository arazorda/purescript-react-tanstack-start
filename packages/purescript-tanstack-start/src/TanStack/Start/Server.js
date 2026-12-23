import {
  getRequest,
  getRequestHeader,
  getRequestHeaders,
  getRequestUrl,
  getRequestIP,
  getRequestHost,
  getRequestProtocol,
  getResponseHeader,
  getResponseHeaders,
  getResponseStatus,
  setResponseHeader,
  appendResponseHeader,
  removeResponseHeader,
  clearResponseHeaders,
  setResponseStatus,
  getCookie,
  getCookies,
  setCookie,
  deleteCookie,
} from "@tanstack/react-start/server";
import { getGlobalStartContext } from "@tanstack/react-start";
import { isNotFound } from "@tanstack/react-router";

function defineOwn(obj, key, value) {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

function headersToObject(headers) {
  const out = {};
  if (headers && typeof headers.forEach === "function") {
    headers.forEach((v, k) => {
      defineOwn(out, k, v);
    });
  } else if (headers && typeof headers === "object") {
    for (const k of Object.keys(headers)) {
      defineOwn(out, k, headers[k]);
    }
  }
  return out;
}

export function getRequestHeader_(name) {
  return getRequestHeader(name) ?? null;
}

export function getRequestHeaders_() {
  return headersToObject(getRequestHeaders());
}

export function getRequestUrl_() {
  const u = getRequestUrl();
  return typeof u === "string" ? u : u.toString();
}

export function getRequestMethod_() {
  const req = getRequest();
  return req && req.method ? String(req.method) : "GET";
}

export function getRequestSignal_() {
  const req = getRequest();
  return req && req.signal ? req.signal : new AbortController().signal;
}

export function getRequestIP_(opts) {
  return getRequestIP(opts) ?? null;
}

export function getRequestHost_(opts) {
  return getRequestHost(opts);
}

export function getRequestProtocol_(opts) {
  return getRequestProtocol(opts);
}

export function getResponseHeader_(name) {
  return getResponseHeader(name) ?? null;
}

export function getResponseHeaders_() {
  return headersToObject(getResponseHeaders());
}

export function getResponseStatus_() {
  return getResponseStatus();
}

export function setResponseHeader_(name, value) {
  setResponseHeader(name, value);
}

export function appendResponseHeader_(name, value) {
  appendResponseHeader(name, value);
}

export function removeResponseHeader_(name) {
  removeResponseHeader(name);
}

export function clearResponseHeaders_() {
  clearResponseHeaders();
}

export function setResponseStatus_(status) {
  setResponseStatus(status);
}

export function getCookie_(name) {
  return getCookie(name) ?? null;
}

export function getCookies_() {
  return getCookies() ?? {};
}

function cleanCookieOpts(opts) {
  const out = {
    httpOnly: opts.httpOnly,
    secure: opts.secure,
    sameSite: opts.sameSite,
    path: opts.path,
  };
  if (opts.domain != null) out.domain = opts.domain;
  if (opts.maxAge != null) out.maxAge = opts.maxAge;
  if (opts.expires != null) out.expires = opts.expires;
  if (opts.partitioned) out.partitioned = true;
  return out;
}

export function setCookieWithOptions_(name, value, opts) {
  setCookie(name, value, cleanCookieOpts(opts));
}

export function deleteCookieWithOptions_(name, opts) {
  const clean = cleanCookieOpts(opts);
  delete clean.expires;
  deleteCookie(name, clean);
}

export function getServerEnv_(name) {
  const env = typeof process !== "undefined" && process.env ? process.env : undefined;
  const v = env ? env[name] : undefined;
  return typeof v === "string" ? v : null;
}

export function getGlobalStartContextRaw_() {
  try {
    const ctx = getGlobalStartContext();
    return ctx === undefined ? null : ctx;
  } catch {
    return null;
  }
}

export function readApiRequestText_(req) {
  return req.text();
}

export function readApiRequestBytes_(req) {
  return req.arrayBuffer().then((buf) => new Uint8Array(buf));
}

export function readApiRequestJson_(mkLeft, mkRight, req) {
  return req
    .json()
    .then((data) => mkRight(data))
    .catch((err) => mkLeft(err && err.message ? String(err.message) : "Invalid JSON body"));
}

export function readApiRequestFormData_(mkLeft, mkRight, req) {
  return req
    .formData()
    .then((fd) => mkRight(fd))
    .catch((err) => mkLeft(err && err.message ? String(err.message) : "Invalid FormData body"));
}

const isPublicError = Symbol.for("purescript-tanstack-start/public-error");
const PUBLIC_ERRORS_KEY = Symbol.for("purescript-tanstack-start/public-errors");
const publicErrors = (globalThis[PUBLIC_ERRORS_KEY] ??= new WeakSet());

function isMarkedPublic(error) {
  return Boolean(error && (publicErrors.has(error) || error[isPublicError]));
}

function markPublic(error) {
  if (error && (typeof error === "object" || typeof error === "function")) {
    publicErrors.add(error);
  }
  return error;
}

function assertPublicCacheHeaders(headers) {
  for (let i = 0; i < headers.length; i++) {
    if (String(headers[i].name).trim().toLowerCase() === "set-cookie") {
      throw new Error("Public GET server functions cannot set Set-Cookie headers.");
    }
  }
}

function applyPublicCacheHeaders(headers) {
  if (headers.length === 0) return;
  if (getResponseHeader("set-cookie") != null) {
    throw new Error(
      "Public GET server functions cannot attach cache headers when a Set-Cookie response header is present."
    );
  }
  const seen = new Set();
  for (let i = 0; i < headers.length; i++) {
    const { name, value } = headers[i];
    const lower = String(name).trim().toLowerCase();
    if (seen.has(lower)) {
      appendResponseHeader(name, value);
    } else {
      seen.add(lower);
      setResponseHeader(name, value);
    }
  }
}

function isServerFnRpcRequest() {
  try {
    return getRequestHeader("x-tsr-serverfn") === "true";
  } catch {
    return false;
  }
}

export function runPublicServerMToWirePromise_(
  resolveCacheHeaders,
  notFoundCacheHeaders,
  encodeWire,
  runAction
) {
  return (async () => {
    try {
      assertPublicCacheHeaders(notFoundCacheHeaders);
      const value = await runAction();
      const cacheHeaders = resolveCacheHeaders(value);
      assertPublicCacheHeaders(cacheHeaders);
      const wireValue = encodeWire(value);
      if (isServerFnRpcRequest()) {
        applyPublicCacheHeaders(cacheHeaders);
      }
      return wireValue;
    } catch (error) {
      if (isNotFound(error)) {
        if (isServerFnRpcRequest()) {
          setResponseStatus(404);
          applyPublicCacheHeaders(notFoundCacheHeaders);
        }
        throw error;
      }
      if (!(error instanceof Error) || isMarkedPublic(error)) throw error;
      console.error(error);
      if (isServerFnRpcRequest()) {
        setResponseStatus(500);
      }
      if (import.meta.env?.DEV) throw markPublic(error);
      throw markPublic(new Error("Server error. The server log has the details."));
    }
  })();
}
