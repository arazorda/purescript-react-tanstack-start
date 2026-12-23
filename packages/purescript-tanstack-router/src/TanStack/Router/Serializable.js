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

export const openReader_ = (stream) => stream.getReader();
export const readChunk_ = (reader) => reader.read();
export const releaseReader_ = (reader) => reader.releaseLock();
export function cancelReader_(reader, reason) {
  // A pending read settles on cancel. Don't let an upstream cleanup failure
  // replace the callback error or prevent releasing the lock.
  reader.cancel(reason).catch(() => {});
  reader.releaseLock();
}

export function textSink_() {
  const decoder = new TextDecoder();
  let text = "";
  return {
    write: (bytes) => () => { text += decoder.decode(bytes, { stream: true }); },
    finish: () => text + decoder.decode(),
  };
}

export function jsDateToIso_(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
    throw new RangeError("Cannot serialize invalid JSDate to ISO-8601 string");
  }
  return d.toISOString();
}

export function parseIsoJsDate_(s) {
  const date = new Date(s);
  return Number.isNaN(date.getTime()) ? null : date;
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

export function base64ToBytes_(str) {
  try {
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(str, "base64"));
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

// JSON drops undefined object fields. Keep the payload present for tagged Unit.
export const payload_ = (value) => value === undefined ? null : value;
export const tag_ = (v) =>
  v && typeof v === "object" && !Array.isArray(v) && Object.hasOwn(v, "__ps") && typeof v.__ps === "string" ? v.__ps : null;
export const hasPayload_ = (v) => Object.hasOwn(v, "v");
export const getPayload_ = (v) => v.v;

export function encodeArray_(toWireA) {
  if (isIdentity(toWireA)) return IDENTITY;
  return (arr) => arr.map(toWireA);
}

export const decodeArray_ = encodeArray_;

export function encodeNullable_(toWireA) {
  if (isIdentity(toWireA)) return IDENTITY;
  return (v) => (v == null ? null : toWireA(v));
}

export const decodeNullable_ = encodeNullable_;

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

export const decodeObject_ = encodeObject_;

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

// Scope scratch state to the current traversal, including recursive codecs.
// Construct the two callbacks once per collection, never once per field.
function resultReader(foldEither) {
  const result = { error: null, value: undefined };
  result.read = foldEither((error) => { result.error = error; })((value) => { result.value = value; });
  return result;
}

function isPlainObject(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function safeDecodeArray_(foldA) {
  return (mkLeft) => (mkRight) => (decodeA) => (v) => {
    if (!Array.isArray(v)) return mkLeft("Expected Array");
    const result = resultReader(foldA);
    const len = v.length;
    const out = new Array(len);
    for (let i = 0; i < len; i++) {
      result.read(decodeA(v[i]));
      if (result.error !== null) return mkLeft(`[${i}]: ${result.error}`);
      out[i] = result.value;
    }
    return mkRight(out);
  };
}

export function safeDecodeObject_(foldA) {
  return (mkLeft) => (mkRight) => (decodeA) => (v) => {
    if (!isPlainObject(v)) {
      return mkLeft("Expected plain Object");
    }
    const out = {};
    const result = resultReader(foldA);
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === "__proto__") return mkLeft("Forbidden key: __proto__");
      result.read(decodeA(v[k]));
      if (result.error !== null) return mkLeft(`.${k}: ${result.error}`);
      out[k] = result.value;
    }
    return mkRight(out);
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
      const result = resultReader(foldVal);
      const out = {};
      for (let i = 0; i < len; i++) {
        const key = keys[i];
        const rawField = Object.prototype.hasOwnProperty.call(v, key) ? v[key] : undefined;
        result.read(fns[i](rawField));
        if (result.error !== null) return mkLeft(`.${key}: ${result.error}`);
        defineOwn(out, key, result.value);
      }
      return mkRight(out);
    };
  };
}
