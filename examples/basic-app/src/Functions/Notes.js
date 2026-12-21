export function readStringField_(key) {
  return (obj) => {
    if (obj && typeof obj === "object" && typeof obj[key] === "string") {
      return obj[key];
    }
    return null;
  };
}
