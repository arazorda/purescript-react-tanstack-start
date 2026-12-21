export function getPublicEnv_(name) {
  const env = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : undefined;
  const val = env ? env[name] : undefined;
  return typeof val === "string" ? val : null;
}
