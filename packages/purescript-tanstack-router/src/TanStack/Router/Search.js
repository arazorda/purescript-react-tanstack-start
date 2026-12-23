export function isFiniteNumber_(n) {
  return typeof n === "number" && Number.isFinite(n);
}

export function isMissing_(v) {
  return v === undefined || v === null;
}

export function getField_(key) {
  return (obj) => obj[key];
}

// TanStack Router's default search parser runs JSON.parse on query values, so URLs like
// `?q=1999` or `?q=true` arrive as JS numbers/booleans rather than strings. Accept finite
// numeric and boolean scalars as strings while rejecting null, undefined, NaN, and objects.
function coerceStringScalar(v) {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return String(v);
  return null;
}

export function readRawString_(nothing) {
  return (just) => (v) => (typeof v === "string" ? just(v) : nothing);
}

export function readStringParam_(nothing) {
  return (just) => (v) => {
    const s = coerceStringScalar(v);
    return s !== null ? just(s) : nothing;
  };
}

export function readIntParam_(nothing) {
  return (just) => (v) =>
    typeof v === "number" && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647
      ? just(v)
      : nothing;
}

export function readNumberParam_(nothing) {
  return (just) => (v) => {
    if (typeof v === "number" && Number.isFinite(v)) return just(v);
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed !== "") {
        const n = Number(trimmed);
        if (Number.isFinite(n)) return just(n);
      }
    }
    return nothing;
  };
}

export function readBooleanParam_(nothing) {
  return (just) => (v) => (typeof v === "boolean" ? just(v) : nothing);
}

export function readStringArrayParam_(nothing) {
  return (just) => (v) => {
    const single = coerceStringScalar(v);
    if (single !== null) return just([single]);
    if (Array.isArray(v)) {
      const out = [];
      for (let i = 0; i < v.length; i++) {
        const s = coerceStringScalar(v[i]);
        if (s === null) return nothing;
        out.push(s);
      }
      return just(out);
    }
    return nothing;
  };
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

export function parseRecord_(entries) {
  return (raw) => {
    const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const out = {};
    for (let i = 0; i < entries.length; i++) {
      const { key, parse } = entries[i];
      const val = Object.prototype.hasOwnProperty.call(src, key) ? src[key] : undefined;
      defineOwn(out, key, parse(val));
    }
    return out;
  };
}

export function serializeRecord_(isJust) {
  return (fromJust) => (entries) => (rec) => {
    const out = {};
    for (let i = 0; i < entries.length; i++) {
      const { key, serialize } = entries[i];
      const maybeVal = serialize(rec[key]);
      if (isJust(maybeVal)) {
        defineOwn(out, key, fromJust(maybeVal));
      }
    }
    return out;
  };
}
