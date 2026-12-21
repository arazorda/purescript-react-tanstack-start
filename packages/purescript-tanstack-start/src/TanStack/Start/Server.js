import {
  getRequestHeader,
  getRequestHeaders,
  getRequestUrl,
  setResponseHeader,
  appendResponseHeader,
  setResponseStatus,
  getCookie,
  setCookie,
  deleteCookie,
} from "@tanstack/react-start/server";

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

export function setCookie_(name, value) {
  setCookie(name, value);
}

export function deleteCookie_(name) {
  deleteCookie(name);
}

export function toWebResponse_(res) {
  return new Response(res.body, {
    status: res.status,
    headers: res.headers,
  });
}

export function jsonStringify_(val) {
  return JSON.stringify(val);
}
