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
