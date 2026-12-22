export function readFormFields_(name, fd) {
  return fd.getAll(name).filter((v) => typeof v === "string");
}

export function readFormFiles_(name, fd) {
  // A browser sends a nameless, empty file for a file input that was left empty.
  return fd.getAll(name).filter((v) => typeof v !== "string" && (v.name !== "" || v.size > 0));
}

export function submittedForm_(event) {
  return new FormData(event.currentTarget, event.nativeEvent.submitter);
}
