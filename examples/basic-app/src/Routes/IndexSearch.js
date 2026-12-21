export function readOptionalString_(key) {
  return (raw) => {
    if (raw && typeof raw === "object" && typeof raw[key] === "string") {
      return raw[key];
    }
    return null;
  };
}

export function serializeOptionalString_(key) {
  return (val) => {
    if (val === null || val === undefined || val === "") {
      return {};
    }
    return { [key]: val };
  };
}
