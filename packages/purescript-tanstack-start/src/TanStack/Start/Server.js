import {
  getRequest,
  getRequestHeader,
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
} from "@tanstack/react-start/server";
import { getGlobalStartContext } from "@tanstack/react-start";
import { isNotFound } from "@tanstack/react-router";

export const getRequest_ = getRequest;

export function getRequestHeader_(name) {
  return getRequestHeader(name) ?? null;
}

export function getRequestUrl_() {
  const u = getRequestUrl();
  return typeof u === "string" ? u : u.toString();
}

export function getRequestIP_(opts) {
  return getRequestIP(opts) ?? null;
}

export const getRequestHost_ = getRequestHost;

export const getRequestProtocol_ = getRequestProtocol;

export function getResponseHeader_(name) {
  return getResponseHeader(name) ?? null;
}

export function getResponseHeaders_() {
  return Object.fromEntries(getResponseHeaders());
}

export const getResponseStatus_ = getResponseStatus;

export const setResponseHeader_ = setResponseHeader;

export const appendResponseHeader_ = appendResponseHeader;

export const removeResponseHeader_ = removeResponseHeader;

export const clearResponseHeaders_ = clearResponseHeaders;

export const setResponseStatus_ = setResponseStatus;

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

export const readApiRequestJson_ = (req) => req.json();
export const readApiRequestFormData_ = (req) => req.formData();

export const isNotFound_ = isNotFound;
export const isError_ = (reason) => reason instanceof Error;

export function validateHeaders_(headers) {
  const scratch = new Headers();
  for (const { name, value } of headers) scratch.append(name, value);
}

export function writeHeaders_(headers) {
  const seen = new Set();
  for (const { name, value } of headers) {
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      appendResponseHeader(name, value);
    } else {
      seen.add(lower);
      setResponseHeader(name, value);
    }
  }
}

export function isServerFnRpcRequest_() {
  try {
    return getRequestHeader("x-tsr-serverfn") === "true";
  } catch {
    return false;
  }
}
