import { RawStream } from "@tanstack/react-start";

export const nullBody_ = null;

export function toWebResponse_(res) {
  // 204 / 205 / 304 responses must have a null body per the Fetch spec
  const body = res.status === 204 || res.status === 205 || res.status === 304 ? null : res.body;
  if (body === null && res.body && typeof res.body.cancel === "function") {
    res.body.cancel().catch(() => {});
  }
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
  }
  return out;
}

function trimSpacesAndTabs(str, start, end) {
  while (start < end && (str.charCodeAt(start) === 32 || str.charCodeAt(start) === 9)) start++;
  while (end > start && (str.charCodeAt(end - 1) === 32 || str.charCodeAt(end - 1) === 9)) end--;
  return str.slice(start, end);
}

function decodeCookieValue(val) {
  if (val.length >= 2 && val.charCodeAt(0) === 34 && val.charCodeAt(val.length - 1) === 34) {
    val = val.slice(1, -1);
  }
  if (!val.includes("%")) return val;
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

export function parseCookieHeader_(header) {
  const out = {};
  if (!header || typeof header !== "string") return out;
  const len = header.length;
  let index = 0;
  while (index < len) {
    let endIdx = header.indexOf(";", index);
    if (endIdx === -1) endIdx = len;
    const eqIdx = header.indexOf("=", index);
    if (eqIdx !== -1 && eqIdx < endIdx) {
      const name = trimSpacesAndTabs(header, index, eqIdx);
      if (name && !Object.prototype.hasOwnProperty.call(out, name)) {
        const rawVal = trimSpacesAndTabs(header, eqIdx + 1, endIdx);
        defineOwn(out, name, decodeCookieValue(rawVal));
      }
    }
    index = endIdx + 1;
  }
  return out;
}

export function lookupCookieHeader_(targetName, header) {
  if (!targetName || !header || typeof header !== "string") return null;
  const len = header.length;
  let index = 0;
  while (index < len) {
    let endIdx = header.indexOf(";", index);
    if (endIdx === -1) endIdx = len;
    const eqIdx = header.indexOf("=", index);
    if (eqIdx !== -1 && eqIdx < endIdx) {
      const name = trimSpacesAndTabs(header, index, eqIdx);
      if (name === targetName) {
        const rawVal = trimSpacesAndTabs(header, eqIdx + 1, endIdx);
        return decodeCookieValue(rawVal);
      }
    }
    index = endIdx + 1;
  }
  return null;
}

export function isSecureApiRequest_(opts, req) {
  if (opts && opts.xForwardedProto) {
    const forwarded = apiRequestHeader_("x-forwarded-proto", req);
    if (forwarded) {
      const first = forwarded.split(",")[0].trim().toLowerCase();
      if (first === "https") return true;
      if (first === "http") return false;
    }
  }
  const url = apiRequestUrl_(req);
  if (!url) return false;
  try {
    return new URL(url, "http://localhost").protocol === "https:";
  } catch {
    return false;
  }
}

// RFC 6265 §4.1.1 / RFC 9110 §5.6.2 HTTP token (tchar)
const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_VALUE_RE = /^[\u0021-\u003A\u003C\u003E-\u007E]*$/;
const COOKIE_DOMAIN_RE = /^([.]?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const COOKIE_PATH_RE = /^[\u0020-\u003A\u003C-\u007E]*$/;
const COOKIE_MAX_AGE_LIMIT = 34560000;

export function serializeSetCookie_(name, value, opts) {
  if (!COOKIE_NAME_RE.test(name)) {
    throw new TypeError(`Invalid cookie name: ${name}`);
  }
  const encodedValue = value ? encodeURIComponent(value) : "";
  if (!COOKIE_VALUE_RE.test(encodedValue)) {
    throw new TypeError(`Invalid cookie value for: ${name}`);
  }
  const nameLower = name.toLowerCase();
  if (!opts.secure) {
    if (nameLower.startsWith("__secure-") || nameLower.startsWith("__host-")) {
      throw new TypeError(`${name} cookies must have the Secure attribute`);
    }
  }
  if (nameLower.startsWith("__host-")) {
    if (opts.path !== "/") throw new TypeError("__Host- cookies must have Path=/");
    if (opts.domain != null && opts.domain !== "") {
      throw new TypeError("__Host- cookies must not have a Domain attribute");
    }
  }

  let str = `${name}=${encodedValue}`;
  if (opts.maxAge != null) {
    const maxAge = Math.max(0, Math.min(Math.trunc(opts.maxAge), COOKIE_MAX_AGE_LIMIT));
    str += `; Max-Age=${maxAge}`;
  }
  if (opts.domain != null && opts.domain !== "") {
    if (!COOKIE_DOMAIN_RE.test(opts.domain)) {
      throw new TypeError(`Invalid cookie domain: ${opts.domain}`);
    }
    str += `; Domain=${opts.domain}`;
  }
  if (opts.path) {
    if (!COOKIE_PATH_RE.test(opts.path)) {
      throw new TypeError(`Invalid cookie path: ${opts.path}`);
    }
    str += `; Path=${opts.path}`;
  }
  if (opts.expires != null) {
    const ms = opts.expires instanceof Date ? opts.expires.valueOf() : Number.NaN;
    if (!Number.isFinite(ms)) {
      throw new TypeError("Invalid cookie expires date");
    }
    str += `; Expires=${opts.expires.toUTCString()}`;
  }
  if (opts.httpOnly) str += "; HttpOnly";
  if (opts.secure) str += "; Secure";
  if (opts.partitioned) str += "; Partitioned";
  if (opts.sameSite === "strict") str += "; SameSite=Strict";
  else if (opts.sameSite === "lax") str += "; SameSite=Lax";
  else if (opts.sameSite === "none") str += "; SameSite=None";
  return str;
}

export function trySerializeSetCookie_(mkLeft, mkRight, name, value, opts) {
  try {
    return mkRight(serializeSetCookie_(name, value, opts));
  } catch (err) {
    return mkLeft(err && err.message ? String(err.message) : "Invalid cookie");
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

export function webResponseHeader_(name, res) {
  if (!res || !res.headers || typeof res.headers.get !== "function") return null;
  return res.headers.get(name) ?? null;
}

export function webResponseHeaders_(res) {
  return headersToObject(res && res.headers);
}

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

export function webResponseBodyStream_(res) {
  return res && res.body ? res.body : null;
}
