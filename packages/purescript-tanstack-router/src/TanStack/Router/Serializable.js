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
      cancelFiber = startProducer(ctrl)(safeClose)((err) => () => safeError(err))();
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
  /^(?:[+-]\d{6}|\d{4})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function jsDateToIso_(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
    throw new RangeError("Cannot serialize invalid JSDate to ISO-8601 string");
  }
  return d.toISOString();
}

export function parseIsoJsDate_(mkLeft) {
  return (mkRight) => (s) => {
    if (typeof s !== "string" || !ISO_DATE_RE.test(s)) {
      return mkLeft("Expected valid ISO date string");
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
    if (w && typeof w === "object" && w.__ps === "L") {
      return left(fromWireL(w.v));
    }
    return right(fromWireR(w.v));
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

export function encodeObject_(toWireA) {
  if (isIdentity(toWireA)) return IDENTITY;
  return (obj) => {
    const out = {};
    for (const k of Object.keys(obj)) {
      Object.defineProperty(out, k, {
        value: toWireA(obj[k]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  };
}

export function decodeObject_(fromWireA) {
  if (isIdentity(fromWireA)) return IDENTITY;
  return (obj) => {
    const out = {};
    for (const k of Object.keys(obj)) {
      Object.defineProperty(out, k, {
        value: fromWireA(obj[k]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  };
}

function defineOwn(obj, key, value) {
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function encodeRecord_(entries) {
  let allId = true;
  for (let i = 0; i < entries.length; i++) {
    if (!isIdentity(entries[i].fn)) {
      allId = false;
      break;
    }
  }
  if (allId) return IDENTITY;
  return (rec) => {
    const out = {};
    for (let i = 0; i < entries.length; i++) {
      const { key, fn } = entries[i];
      defineOwn(out, key, fn(rec[key]));
    }
    return out;
  };
}

export const decodeRecord_ = encodeRecord_;

function unpackEither(foldEither, e) {
  let ok = false;
  let val;
  let err;
  foldEither((msg) => {
    ok = false;
    err = msg;
  })((v) => {
    ok = true;
    val = v;
  })(e);
  return { ok, val, err };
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
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) {
      const r = unpackEither(foldA, decodeA(v[i]));
      if (!r.ok) return mkLeft(`[${i}]: ${r.err}`);
      out[i] = r.val;
    }
    return mkRight(out);
  };
}

export function safeDecodeNullable_(foldA) {
  return (mkLeft) => (mkRight) => (decodeA) => (v) => {
    if (v === null || v === undefined) return mkRight(null);
    const r = unpackEither(foldA, decodeA(v));
    if (!r.ok) return mkLeft(r.err);
    return mkRight(r.val);
  };
}

export function safeDecodeObject_(foldA) {
  return (mkLeft) => (mkRight) => (decodeA) => (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      return mkLeft("Expected plain Object");
    }
    const out = {};
    for (const k of Object.keys(v)) {
      if (k === "__proto__") return mkLeft("Forbidden key: __proto__");
      const r = unpackEither(foldA, decodeA(v[k]));
      if (!r.ok) return mkLeft(`.${k}: ${r.err}`);
      Object.defineProperty(out, k, {
        value: r.val,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return mkRight(out);
  };
}

export function safeDecodeMaybe_(foldA) {
  return (mkLeft) => (mkRight) => (nothing) => (just) => (decodeA) => (v) => {
    if (v === null || v === undefined) return mkRight(nothing);
    if (typeof v === "object" && !Array.isArray(v)) {
      if (v.__ps === "N") return mkRight(nothing);
      if (v.__ps === "J") {
        const r = unpackEither(foldA, decodeA(v.v));
        if (!r.ok) return mkLeft(`Just: ${r.err}`);
        return mkRight(just(r.val));
      }
    }
    const plain = unpackEither(foldA, decodeA(v));
    if (plain.ok) return mkRight(just(plain.val));
    return mkLeft(`Expected Maybe wire value or valid inner value (${plain.err})`);
  };
}

export function safeDecodeEither_(foldA) {
  return (foldB) => (mkLeft) => (mkRight) => (mkEithLeft) => (mkEithRight) => (decodeL) => (decodeR) => (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      return mkLeft("Expected Either wire object");
    }
    if (v.__ps === "L") {
      const r = unpackEither(foldA, decodeL(v.v));
      if (!r.ok) return mkLeft(`Left: ${r.err}`);
      return mkRight(mkEithLeft(r.val));
    }
    if (v.__ps === "R") {
      const r = unpackEither(foldB, decodeR(v.v));
      if (!r.ok) return mkLeft(`Right: ${r.err}`);
      return mkRight(mkEithRight(r.val));
    }
    return mkLeft('Expected Either tag "__ps": "L" or "R"');
  };
}

export function safeDecodeTuple_(foldA) {
  return (foldB) => (mkLeft) => (mkRight) => (mkTuple) => (decodeA) => (decodeB) => (v) => {
    if (!Array.isArray(v) || v.length !== 2) {
      return mkLeft("Expected 2-element Tuple array");
    }
    const rA = unpackEither(foldA, decodeA(v[0]));
    if (!rA.ok) return mkLeft(`[0]: ${rA.err}`);
    const rB = unpackEither(foldB, decodeB(v[1]));
    if (!rB.ok) return mkLeft(`[1]: ${rB.err}`);
    return mkRight(mkTuple(rA.val)(rB.val));
  };
}

export function safeDecodeRecord_(foldVal) {
  return (mkLeft) => (mkRight) => (entries) => (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      return mkLeft("Expected Record object");
    }
    const out = {};
    for (let i = 0; i < entries.length; i++) {
      const { key, fn } = entries[i];
      const rawField = Object.prototype.hasOwnProperty.call(v, key) ? v[key] : undefined;
      const r = unpackEither(foldVal, fn(rawField));
      if (!r.ok) return mkLeft(`.${key}: ${r.err}`);
      defineOwn(out, key, r.val);
    }
    return mkRight(out);
  };
}
