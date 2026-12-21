const IDENTITY = (x) => x;
IDENTITY.__psWireIdentity = true;

export const identityWire_ = IDENTITY;

function isIdentity(fn) {
  return fn === IDENTITY || fn.__psWireIdentity === true;
}

export function encodeMaybe_(toWireA) {
  return (justTag) => (m) => {
    if (m && m.constructor && m.constructor.name === "Nothing") {
      return { __ps: "N" };
    }
    return { __ps: justTag, v: toWireA(m.value0) };
  };
}

export function decodeMaybe_(nothing) {
  return (just) => (fromWireA) => (w) => {
    if (w && typeof w === "object" && w.__ps === "J") {
      return just(fromWireA(w.v));
    }
    return nothing;
  };
}

export function encodeEither_(toWireL) {
  return (toWireR) => (e) => {
    if (e && e.constructor && e.constructor.name === "Left") {
      return { __ps: "L", v: toWireL(e.value0) };
    }
    return { __ps: "R", v: toWireR(e.value0) };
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

export function encodeTuple_(toWireA) {
  return (toWireB) => (t) => [toWireA(t.value0), toWireB(t.value1)];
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
      out[k] = toWireA(obj[k]);
    }
    return out;
  };
}

export function decodeObject_(fromWireA) {
  if (isIdentity(fromWireA)) return IDENTITY;
  return (obj) => {
    const out = {};
    for (const k of Object.keys(obj)) {
      out[k] = fromWireA(obj[k]);
    }
    return out;
  };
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
      out[key] = fn(rec[key]);
    }
    return out;
  };
}

export function decodeRecord_(entries) {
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
      out[key] = fn(rec[key]);
    }
    return out;
  };
}
