export function newFormData_() {
  return new FormData();
}

export function appendFormField_(name, value, fd) {
  fd.append(name, value);
}

export function setFormField_(name, value, fd) {
  fd.set(name, value);
}

export function readFormField_(name, fd) {
  const v = fd.get(name);
  return typeof v === "string" ? v : null;
}

export function readAllFormFields_(name, fd) {
  return fd.getAll(name).filter((v) => typeof v === "string");
}

export function hasFormField_(name, fd) {
  return fd.has(name);
}
