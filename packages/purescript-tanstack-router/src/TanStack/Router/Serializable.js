import { defer } from "@tanstack/react-router";

const IDENTITY = (x) => x;
IDENTITY.__psWireIdentity = true;

export const identityWire_ = IDENTITY;
export const nullJson_ = null;

function isIdentity(fn) {
  return fn === IDENTITY || fn.__psWireIdentity === true;
}

export function deferPromise_(promise) {
  return () => defer(promise);
}

let _textEncoder;
let _textDecoder;
const getTextEncoder = () => (_textEncoder ??= new TextEncoder());
const getTextDecoder = () => (_textDecoder ??= new TextDecoder());

export function utf8Encode(str) {
  return getTextEncoder().encode(str);
}

export function utf8Decode(bytes) {
  return getTextDecoder().decode(bytes);
}

export function formatSseEvent_(event) {
  return (id) => (data) => {
    let out = "";
    if (event != null) out += `event: ${String(event).replace(/[\r\n]/g, "")}\n`;
    if (id != null) out += `id: ${String(id).replace(/[\r\n\0]/g, "")}\n`;
    for (const line of String(data).split(/\r\n|\r|\n/)) {
      out += `data: ${line}\n`;
    }
    return `${out}\n`;
  };
}

export function createByteStream_(startProducer) {
  let closed = false;
  let cancelFiber = null;
  return new ReadableStream({
    start(controller) {
      const safeClose = () => {
        if (!closed) {
          closed = true;
          cancelFiber = null;
          try {
            controller.close();
          } catch {}
        }
      };
      const safeError = (err) => {
        if (!closed) {
          closed = true;
          cancelFiber = null;
          try {
            controller.error(err);
          } catch {}
        }
      };
      const ctrl = {
        enqueue: (chunk) => () => {
          if (!closed) {
            try {
              controller.enqueue(chunk);
            } catch {
              closed = true;
            }
          }
        },
        enqueueText: (text) => () => {
          if (!closed) {
            try {
              controller.enqueue(getTextEncoder().encode(text));
            } catch {
              closed = true;
            }
          }
        },
        close: () => {
          safeClose();
        },
        error: (err) => () => {
          safeError(err);
        },
      };
      const kill = startProducer(ctrl)(safeClose)((err) => () => safeError(err))();
      if (!closed) {
        cancelFiber = kill;
      }
    },
    cancel() {
      closed = true;
      if (cancelFiber) {
        const kill = cancelFiber;
        cancelFiber = null;
        kill();
      }
    },
  });
}

export function readByteStreamChunks_(stream, onChunk) {
  return (async () => {
    const reader = stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) onChunk(value)();
      }
    } catch (err) {
      try {
        await reader.cancel(err);
      } catch {}
      throw err;
    } finally {
      reader.releaseLock();
    }
  })();
}

export function readByteStreamText_(stream) {
  return new Response(stream).text();
}

const ISO_DATE_RE =
  /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

function daysInMonth(year, month) {
  const d = new Date(0);
  d.setUTCFullYear(year, month, 0);
  return d.getUTCDate();
}

export function jsDateToIso_(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
    throw new RangeError("Cannot serialize invalid JSDate to ISO-8601 string");
  }
  return d.toISOString();
}

export function parseIsoJsDate_(mkLeft) {
  return (mkRight) => (s) => {
    if (typeof s !== "string") {
      return mkLeft("Expected valid ISO date string");
    }
    const m = ISO_DATE_RE.exec(s);
    if (!m) {
      return mkLeft("Expected valid ISO date string");
    }
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const second = Number(m[6]);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > daysInMonth(year, month) ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      return mkLeft("Expected valid ISO date string");
    }
    if (m[7] !== "Z") {
      const tzHour = Number(m[9]);
      const tzMin = Number(m[10]);
      if (tzHour > 23 || tzMin > 59) {
        return mkLeft("Expected valid ISO date string");
      }
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? mkLeft("Expected valid ISO date string") : mkRight(d);
  };
}

export function bytesToBase64_(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
  }
  return btoa(parts.join(""));
}

export function base64ToBytes_(mkLeft) {
  return (mkRight) => (str) => {
    if (typeof str !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(str) || str.length % 4 !== 0) {
      return mkLeft("Expected valid base64 string");
    }
    try {
      if (typeof Buffer !== "undefined") {
        const buf = Buffer.from(str, "base64");
        return mkRight(new Uint8Array(buf));
      }
      const bin = atob(str);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return mkRight(out);
    } catch {
      return mkLeft("Expected valid base64 string");
    }
  };
}

export const wireNothing_ = { __ps: "N" };

export function wireJust_(v) {
  return { __ps: "J", v };
}

export function wireLeft_(v) {
  return { __ps: "L", v };
}

export function wireRight_(v) {
  return { __ps: "R", v };
}

export function wireTuple_(a) {
  return (b) => [a, b];
}

export function decodeMaybe_(nothing) {
  return (just) => (fromWireA) => (w) => {
    if (w && typeof w === "object" && w.__ps === "J") {
      return just(fromWireA(w.v));
    }
    return nothing;
  };
}

export function decodeEither_(left) {
  return (right) => (fromWireL) => (fromWireR) => (w) => {
    if (w && typeof w === "object") {
      if (w.__ps === "L") return left(fromWireL(w.v));
      if (w.__ps === "R") return right(fromWireR(w.v));
    }
    throw new Error('Malformed Either wire value: expected { __ps: "L" | "R", v }');
  };
}

export function decodeTuple_(mkTuple) {
  return (fromWireA) => (fromWireB) => (w) =>
    mkTuple(fromWireA(w[0]))(fromWireB(w[1]));
}

export function encodeArray_(toWireA) {
  if (isIdentity(toWireA)) return IDENTITY;
  return (arr) => arr.map(toWireA);
}

export function decodeArray_(fromWireA) {
  if (isIdentity(fromWireA)) return IDENTITY;
  return (arr) => arr.map(fromWireA);
}

export function encodeNullable_(toWireA) {
  if (isIdentity(toWireA)) return IDENTITY;
  return (v) => (v == null ? null : toWireA(v));
}

export function decodeNullable_(fromWireA) {
  if (isIdentity(fromWireA)) return IDENTITY;
  return (v) => (v == null ? null : fromWireA(v));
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

export function encodeObject_(toWireA) {
  if (isIdentity(toWireA)) return IDENTITY;
  return (obj) => {
    const out = {};
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      defineOwn(out, k, toWireA(obj[k]));
    }
    return out;
  };
}

export function decodeObject_(fromWireA) {
  if (isIdentity(fromWireA)) return IDENTITY;
  return (obj) => {
    const out = {};
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      defineOwn(out, k, fromWireA(obj[k]));
    }
    return out;
  };
}

export function encodeRecord_(entries) {
  const len = entries.length;
  let allId = true;
  const keys = new Array(len);
  const fns = new Array(len);
  for (let i = 0; i < len; i++) {
    const entry = entries[i];
    keys[i] = entry.key;
    if (isIdentity(entry.fn)) {
      fns[i] = null;
    } else {
      fns[i] = entry.fn;
      allId = false;
    }
  }
  if (allId) return IDENTITY;
  return (rec) => {
    const out = {};
    for (let i = 0; i < len; i++) {
      const k = keys[i];
      const fn = fns[i];
      defineOwn(out, k, fn === null ? rec[k] : fn(rec[k]));
    }
    return out;
  };
}

export const decodeRecord_ = encodeRecord_;

// Reusable scratch state for synchronous PureScript Either unfolding (zero closures/objects per field).
let _ok = false;
let _val;
let _err;
const _onLeft = (msg) => {
  _ok = false;
  _err = msg;
  _val = undefined;
};
const _onRight = (v) => {
  _ok = true;
  _val = v;
  _err = undefined;
};

function unpackEither(foldEither, e) {
  foldEither(_onLeft)(_onRight)(e);
}

function isPlainObject(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function safeDecodeUnit_(unitVal) {
  return (mkLeft) => (mkRight) => (v) =>
    v === undefined || v === null ? mkRight(unitVal) : mkLeft("Expected Unit");
}

export function safeDecodeBoolean_(mkLeft) {
  return (mkRight) => (v) =>
    typeof v === "boolean" ? mkRight(v) : mkLeft("Expected Boolean");
}

export function safeDecodeInt_(mkLeft) {
  return (mkRight) => (v) =>
    typeof v === "number" && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647
      ? mkRight(v)
      : mkLeft("Expected Int");
}

export function safeDecodeNumber_(mkLeft) {
  return (mkRight) => (v) =>
    typeof v === "number" && Number.isFinite(v)
      ? mkRight(v)
      : mkLeft("Expected finite Number");
}

export function safeDecodeString_(mkLeft) {
  return (mkRight) => (v) =>
    typeof v === "string" ? mkRight(v) : mkLeft("Expected String");
}

export function safeDecodeArray_(foldA) {
  return (mkLeft) => (mkRight) => (decodeA) => (v) => {
    if (!Array.isArray(v)) return mkLeft("Expected Array");
    const len = v.length;
    const out = new Array(len);
    for (let i = 0; i < len; i++) {
      unpackEither(foldA, decodeA(v[i]));
      if (!_ok) return mkLeft(`[${i}]: ${_err}`);
      out[i] = _val;
    }
    _val = undefined;
    return mkRight(out);
  };
}

export function safeDecodeNullable_(foldA) {
  return (mkLeft) => (mkRight) => (decodeA) => (v) => {
    if (v === null || v === undefined) return mkRight(null);
    unpackEither(foldA, decodeA(v));
    if (!_ok) return mkLeft(_err);
    const val = _val;
    _val = undefined;
    return mkRight(val);
  };
}

export function safeDecodeObject_(foldA) {
  return (mkLeft) => (mkRight) => (decodeA) => (v) => {
    if (!isPlainObject(v)) {
      return mkLeft("Expected plain Object");
    }
    const out = {};
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === "__proto__") return mkLeft("Forbidden key: __proto__");
      unpackEither(foldA, decodeA(v[k]));
      if (!_ok) return mkLeft(`.${k}: ${_err}`);
      out[k] = _val;
    }
    _val = undefined;
    return mkRight(out);
  };
}

export function safeDecodeMaybe_(foldA) {
  return (mkLeft) => (mkRight) => (nothing) => (just) => (decodeA) => (v) => {
    if (v === null || v === undefined) return mkRight(nothing);
    if (typeof v === "object" && !Array.isArray(v)) {
      if (v.__ps === "N") return mkRight(nothing);
      if (v.__ps === "J") {
        if (!Object.prototype.hasOwnProperty.call(v, "v")) {
          return mkLeft('Just: missing "v" field');
        }
        unpackEither(foldA, decodeA(v.v));
        if (!_ok) return mkLeft(`Just: ${_err}`);
        const val = _val;
        _val = undefined;
        return mkRight(just(val));
      }
    }
    unpackEither(foldA, decodeA(v));
    if (_ok) {
      const val = _val;
      _val = undefined;
      return mkRight(just(val));
    }
    return mkLeft(`Expected Maybe wire value or valid inner value (${_err})`);
  };
}

export function safeDecodeEither_(foldA) {
  return (foldB) => (mkLeft) => (mkRight) => (mkEithLeft) => (mkEithRight) => (decodeL) => (decodeR) => (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      return mkLeft("Expected Either wire object");
    }
    if (v.__ps === "L") {
      unpackEither(foldA, decodeL(v.v));
      if (!_ok) return mkLeft(`Left: ${_err}`);
      const val = _val;
      _val = undefined;
      return mkRight(mkEithLeft(val));
    }
    if (v.__ps === "R") {
      unpackEither(foldB, decodeR(v.v));
      if (!_ok) return mkLeft(`Right: ${_err}`);
      const val = _val;
      _val = undefined;
      return mkRight(mkEithRight(val));
    }
    return mkLeft('Expected Either tag "__ps": "L" or "R"');
  };
}

export function safeDecodeTuple_(foldA) {
  return (foldB) => (mkLeft) => (mkRight) => (mkTuple) => (decodeA) => (decodeB) => (v) => {
    if (!Array.isArray(v) || v.length !== 2) {
      return mkLeft("Expected 2-element Tuple array");
    }
    unpackEither(foldA, decodeA(v[0]));
    if (!_ok) return mkLeft(`[0]: ${_err}`);
    const valA = _val;
    unpackEither(foldB, decodeB(v[1]));
    if (!_ok) return mkLeft(`[1]: ${_err}`);
    const valB = _val;
    _val = undefined;
    return mkRight(mkTuple(valA)(valB));
  };
}

export function safeDecodeRecord_(foldVal) {
  return (mkLeft) => (mkRight) => (entries) => {
    const len = entries.length;
    const keys = new Array(len);
    const fns = new Array(len);
    for (let i = 0; i < len; i++) {
      keys[i] = entries[i].key;
      fns[i] = entries[i].fn;
    }
    return (v) => {
      if (!isPlainObject(v)) {
        return mkLeft("Expected Record object");
      }
      const out = {};
      for (let i = 0; i < len; i++) {
        const key = keys[i];
        const rawField = Object.prototype.hasOwnProperty.call(v, key) ? v[key] : undefined;
        unpackEither(foldVal, fns[i](rawField));
        if (!_ok) return mkLeft(`.${key}: ${_err}`);
        defineOwn(out, key, _val);
      }
      _val = undefined;
      return mkRight(out);
    };
  };
}
