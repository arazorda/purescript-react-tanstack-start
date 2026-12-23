export const numberString_ = String;
export const parseNumber_ = Number;
export const getField_ = (key) => (obj) => obj[key];

export const parseRecord_ = (entries) => (raw) => {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return Object.fromEntries(entries.map(({ key, parse }) =>
    [key, parse(Object.hasOwn(src, key) ? src[key] : undefined)]
  ));
};

export const fromEntries_ = (entries) => Object.fromEntries(entries.map(({ key, value }) => [key, value]));
