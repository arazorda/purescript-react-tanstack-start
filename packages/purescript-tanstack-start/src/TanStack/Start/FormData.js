export function snapshotFormData_(fd) {
  const entries = new Map();
  for (const [key, value] of fd) {
    if (!entries.has(key)) entries.set(key, []);
    entries.get(key).push(value);
  }
  return entries;
}

export function readFormFields_(name, fd) {
  return (fd.get(name) ?? []).filter((v) => typeof v === "string");
}

export function readFormFiles_(name, fd) {
  // A browser sends a nameless, empty file for a file input that was left empty.
  return (fd.get(name) ?? []).filter((v) => typeof v !== "string" && (v.name !== "" || v.size > 0));
}

export function submittedForm_(event) {
  return new FormData(event.currentTarget, event.nativeEvent.submitter);
}
