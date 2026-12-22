import { getGlobalStartContext } from "@tanstack/react-start";

export function getGlobalStartContext_() {
  const ctx = getGlobalStartContext();
  if (!ctx || typeof ctx !== "object") {
    throw new Error(
      "Global request context is not available here. Call getGlobalRequestContext only inside server handlers after global request middleware has run."
    );
  }
  return ctx;
}
