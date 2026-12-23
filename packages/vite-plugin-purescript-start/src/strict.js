// Finds what the types can't check in an app's PureScript. It reads the sources, because the
// compilers inline these functions.
import fs from "node:fs";
import path from "node:path";
import { stripPureScriptCommentsAndStrings } from "./purs-lexer.js";

const unchecked =
  /\bforeign\s+import\s+(?!data\b)\w+|\bTanStack\.(?:Router|Start)\.[A-Z][\w.]*|\bunsafe[A-Z]\w*|\bdefineStart(?:With)?\b/g;

// Under purs-backend-es, `handler preventDefault \_ -> ...` / `handler stopPropagation \_ -> ...`
// (and `const` callbacks) get beta-reduced and silently delete `preventDefault(x)` /
// `stopPropagation(x)` because `EventFn` hides `unsafePerformEffect` behind a pure return value
// that `_` discards.
const droppedEventEffect =
  /\b(?:[A-Z][\w']*\.)*handler\s+(?:\([^()]*\b(?:preventDefault|stopPropagation)\b[^()]*\)|(?:[A-Z][\w']*\.)*(?:preventDefault|stopPropagation))\s+(?:\$\s*)?(?:\(\s*)?(?:\\_\s*->|const\b)/g;

const stripTextAndComments = (source) => stripPureScriptCommentsAndStrings(source);

// In PureScript, `.field` after a lowercase identifier or closing delimiter (`cfg.unsafeMode`,
// `(f x).unsafeMode`, `_.unsafeMode`) is record access, whereas `.fn` after a capitalized module
// alias (`R.unsafeTrustedHtml`, `Unsafe.Coerce.unsafeCoerce`) is a qualified value import.
function isRecordFieldAccess(source, index) {
  if (index === 0 || source[index - 1] !== ".") return false;
  const before = source.slice(0, index);
  return !/(?:^|[^\w'])[A-Z][\w']*\.$/.test(before);
}

// Ignore harmless record field labels inside `{ unsafeFlag :: Boolean }` or `{ unsafeFlag: true }`.
function isRecordFieldLabel(source, index, length) {
  const before = source.slice(0, index);
  const after = source.slice(index + length);
  return /[{,]\s*$/.test(before) && /^\s*(?::(?!:)|::)/.test(after);
}

function isAllowed(moduleName, allow) {
  if (!moduleName) return false;
  return allow.some((entry) => {
    if (entry.endsWith(".*")) {
      const prefix = entry.slice(0, -1);
      return moduleName.startsWith(prefix);
    }
    return entry === moduleName;
  });
}

/** Throws if the app's modules in `folder` contain unchecked code. */
export function checkSources(folder, { generated, allow = [] }) {
  const problems = [];
  const startPursPath = path.resolve(folder, "Start.purs");
  for (const name of fs.readdirSync(folder, { recursive: true }).sort()) {
    const file = path.join(folder, name);
    if (!name.endsWith(".purs") || file === generated) continue;
    const source = stripTextAndComments(fs.readFileSync(file, "utf8"));
    const moduleName = source.match(/^\s*module\s+([\w.']+)/)?.[1];
    if (isAllowed(moduleName, allow)) continue;
    const isStartEntry = path.resolve(file) === startPursPath && moduleName === "Start";
    for (const { 0: text, index } of source.matchAll(unchecked)) {
      if (text.startsWith("unsafe") && (isRecordFieldAccess(source, index) || isRecordFieldLabel(source, index, text.length))) continue;
      if (text.startsWith("defineStart")) {
        if (isStartEntry || isRecordFieldAccess(source, index)) continue;
      }
      problems.push({ file, line: source.slice(0, index).split("\n").length, text, kind: "unchecked" });
    }
    for (const { 0: text, index } of source.matchAll(droppedEventEffect)) {
      if (isRecordFieldAccess(source, index)) continue;
      problems.push({
        file,
        line: source.slice(0, index).split("\n").length,
        text: text.replace(/\s+/g, " "),
        kind: "droppedEventEffect",
      });
    }
  }
  if (problems.length === 0) return;
  const [{ file, line }] = problems;
  const list = problems.map((problem) => `  ${path.relative(process.cwd(), problem.file)}:${problem.line} ${problem.text}`).join("\n");
  const help = [
    problems.some(({ text }) => text.startsWith("TanStack.")) && "Import TanStack.Router and TanStack.Start instead of the modules under them.",
    problems.some(({ text }) => text.startsWith("defineStart")) && "Call defineStart / defineStartWith only in src/Start.purs so StartContext matches the active global middleware.",
    problems.some(({ kind }) => kind === "droppedEventEffect") &&
      "purs-backend-es drops React.Basic.DOM.Events.preventDefault / stopPropagation when the handler discards its argument (`\\_ ->` or `const`). Use `handler nativeEvent \\e -> do Web.Event.Event.preventDefault e ...` (or `TanStack.Start.formSubmit` for forms).",
    'Once you have reviewed a module, list it in the plugin\'s options: strict: { allow: ["My.Module", "Interop.*"] }.',
  ];
  const error = new Error(`Found code that the types can't check:\n${list}\n${help.filter(Boolean).join("\n")}`);
  throw Object.assign(error, { loc: { file, line, column: 1 } });
}
