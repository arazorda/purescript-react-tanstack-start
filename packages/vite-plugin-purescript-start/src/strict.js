// Finds what the types can't check in an app's PureScript. It reads the sources, because the
// compilers inline these functions.
import fs from "node:fs";
import path from "node:path";

const unchecked = /\bforeign\s+import\s+(?!data\b)\w+|\bTanStack\.(?:Router|Start)\.[A-Z][\w.]*|\bunsafe[A-Z]\w*/g;
const textAndComments = /"""[\s\S]*?"""|"(?:\\[\s\S]|[^"\\])*"|(?<![\w'])'(?:\\.|[^'\\\n])'|\{-[\s\S]*?-\}|--+(?![!#$%&*+./<=>?@\\^|~:-]).*$/gm;

/** Throws if the app's modules in `folder` contain unchecked code. */
export function checkSources(folder, { generated, allow = [] }) {
  const problems = [];
  for (const name of fs.readdirSync(folder, { recursive: true }).sort()) {
    const file = path.join(folder, name);
    if (!name.endsWith(".purs") || file === generated) continue;
    const source = fs.readFileSync(file, "utf8").replace(textAndComments, (match) => match.replace(/[^\n]/g, " "));
    if (allow.includes(source.match(/^\s*module\s+([\w.']+)/)?.[1])) continue;
    for (const { 0: text, index } of source.matchAll(unchecked)) {
      problems.push({ file, line: source.slice(0, index).split("\n").length, text });
    }
  }
  if (problems.length === 0) return;
  const [{ file, line }] = problems;
  const list = problems.map((problem) => `  ${path.relative(process.cwd(), problem.file)}:${problem.line} ${problem.text}`).join("\n");
  const help = [
    problems.some(({ text }) => text.startsWith("TanStack.")) && "Import TanStack.Router and TanStack.Start instead of the modules under them.",
    'Once you have reviewed a module, list it in the plugin\'s options: strict: { allow: ["My.Module"] }.',
  ];
  const error = new Error(`Found code that the types can't check:\n${list}\n${help.filter(Boolean).join("\n")}`);
  throw Object.assign(error, { loc: { file, line, column: 1 } });
}
