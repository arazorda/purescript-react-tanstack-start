export const jsonRoundTrip = (value) => JSON.parse(JSON.stringify(value));
export const location = (pathname) => ({ location: { pathname, searchStr: "" }, context: {} });
