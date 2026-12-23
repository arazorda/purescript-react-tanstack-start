// Finds what the types can't check in an app's PureScript. It reads the sources, because the
// compilers inline these functions.
import fs from "node:fs";
import path from "node:path";

const unchecked =
  /\bforeign\s+import\s+(?!data\b)\w+|\bTanStack\.(?:Router|Start)\.[A-Z][\w.]*|\bunsafe[A-Z]\w*|\bdefineStart(?:With)?\b/g;

// Strip comments (including nested block comments) and string/char literals while preserving
// newlines so line numbers stay accurate. Single-line `"..."` strings cannot span raw newlines
// without `\` continuations, preventing unterminated/commented quotes from hiding live code.
function stripTextAndComments(source) {
  const token =
    /--+(?![!#$%&*+./<=>?@\\^|~:-])[^\n]*|\{-|"""[\s\S]*?"{3,}|"(?:\\[\s\S]|[^"\\\n])*"|(?<![\w'])'(?:\\.|[^'\\\n])'/g;
  let result = "";
  let start = 0;
  for (let match; (match = token.exec(source)); ) {
    result += source.slice(start, match.index);
    if (match[0] === "{-") {
      const block = /\{-|-\}/g;
      block.lastIndex = token.lastIndex;
      let depth = 1;
      while (depth > 0) {
        const delimiter = block.exec(source);
        if (!delimiter) {
          return result + source.slice(match.index);
        }
        depth += delimiter[0] === "{-" ? 1 : -1;
      }
      token.lastIndex = block.lastIndex;
      result += source.slice(match.index, token.lastIndex).replace(/[^\n]/g, " ");
    } else {
      result += match[0].replace(/[^\n]/g, " ");
    }
    start = token.lastIndex;
  }
  return result + source.slice(start);
}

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
      problems.push({ file, line: source.slice(0, index).split("\n").length, text });
    }
  }
  if (problems.length === 0) return;
  const [{ file, line }] = problems;
  const list = problems.map((problem) => `  ${path.relative(process.cwd(), problem.file)}:${problem.line} ${problem.text}`).join("\n");
  const help = [
    problems.some(({ text }) => text.startsWith("TanStack.")) && "Import TanStack.Router and TanStack.Start instead of the modules under them.",
    problems.some(({ text }) => text.startsWith("defineStart")) && "Call defineStart / defineStartWith only in src/Start.purs so StartContext matches the active global middleware.",
    'Once you have reviewed a module, list it in the plugin\'s options: strict: { allow: ["My.Module", "Interop.*"] }.',
  ];
  const error = new Error(`Found code that the types can't check:\n${list}\n${help.filter(Boolean).join("\n")}`);
  throw Object.assign(error, { loc: { file, line, column: 1 } });
}
