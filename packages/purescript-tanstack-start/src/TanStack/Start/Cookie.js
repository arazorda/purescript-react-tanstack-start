export function firstValues_(pairs) {
  const out = Object.create(null);
  for (const { name, value } of pairs) {
    if (!Object.hasOwn(out, name)) out[name] = value;
  }
  return out;
}

export function encodeValue_(value) {
  try { return encodeURIComponent(value); } catch { return null; }
}

export function decodeValue_(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}
