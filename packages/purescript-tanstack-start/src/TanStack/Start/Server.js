import {
  getRequest,
  getRequestHeader,
  getRequestHeaders,
  getRequestUrl,
  setResponseHeader,
  appendResponseHeader,
  setResponseStatus,
  getCookie,
  getCookies,
  setCookie,
  deleteCookie,
} from "@tanstack/react-start/server";
import { getGlobalStartContext } from "@tanstack/react-start";

export function getRequestHeader_(name) {
  return getRequestHeader(name) ?? null;
}

export function getRequestHeaders_() {
  const headers = getRequestHeaders();
  const out = {};
  if (headers && typeof headers.forEach === "function") {
    headers.forEach((v, k) => {
      out[k] = v;
    });
  } else if (headers && typeof headers === "object") {
    Object.assign(out, headers);
  }
  return out;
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

export function setResponseHeader_(name, value) {
  setResponseHeader(name, value);
}

export function appendResponseHeader_(name, value) {
  appendResponseHeader(name, value);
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
  return out;
}

export function setCookieWithOptions_(name, value, opts) {
  setCookie(name, value, cleanCookieOpts(opts));
}

export function deleteCookieWithOptions_(name, opts) {
  deleteCookie(name, cleanCookieOpts(opts));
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

export function readApiRequestText_(req) {
  return req.text();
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
