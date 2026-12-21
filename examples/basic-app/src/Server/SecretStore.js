import process from "node:process";

// Sentinel secret used by automated tests to prove zero leakage into client bundles.
const SERVER_ONLY_SECRET = "SUPER_SECRET_SERVER_ONLY_TOKEN_987654321";

const notes = [
  { id: 1, title: "PureScript + TanStack Start SSR works!" },
  { id: 2, title: "Zero server code leaked to client bundle" },
];

const posts = {
  "1": { id: "1", title: "Type-Safe Full-Stack PureScript", body: "Built on React 19 + TanStack Start." },
  "2": { id: "2", title: "Zero-Cost Abstractions", body: "Phantom RouteHandles and ServerM erase completely at runtime." },
};

export function readNotes_() {
  return notes.slice();
}

export function appendNote_(title) {
  return () => {
    const note = { id: notes.length + 1, title };
    notes.push(note);
    return note;
  };
}

export function readServerMeta_() {
  return {
    pid: process.pid,
    secretLength: SERVER_ONLY_SECRET.length,
  };
}

export function lookupPost_(id) {
  return () => posts[id] ?? null;
}
