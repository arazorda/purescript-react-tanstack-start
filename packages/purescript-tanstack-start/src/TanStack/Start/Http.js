export function toWebResponse_(res) {
  // 204 / 304 responses must have a null body per the Fetch spec
  const body = res.status === 204 || res.status === 304 ? null : res.body;
  return new Response(body, {
    status: res.status,
    headers: res.headers,
  });
}

export function jsonStringify_(val) {
  return JSON.stringify(val);
}
