// Fast Refresh for compiled PureScript. `@vitejs/plugin-react` only handles components it
// finds in JSX and TypeScript files, so compiled modules register their own.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import MagicString from "magic-string";
import { normalizePath } from "vite";

const RUNTIME = "virtual:purescript-start/refresh";
const runtimeFile = new URL("./refresh-runtime.js", import.meta.url);

const importPattern = /^import \* as (\w+) from "\.\.\/([^"]+)\/index\.js";$/gm;
const constructorPattern = /^var ([\w$]+) = (?:\/\* #__PURE__ \*\/ )?(\(function \(\) \{\n {4}function \1\([\s\S]*?^\}\)\(\));$/gm;

const addRuntime = (source) => ({
  code: source.prepend(`import * as $refresh from "${RUNTIME}";\n`).toString(),
  map: source.generateMap({ hires: true }),
});

export function refreshModule(code, name) {
  const source = new MagicString(code);
  const quoted = JSON.stringify(name);
  for (const [text, constructor, create] of code.matchAll(constructorPattern)) {
    const hash = createHash("sha256").update(create).digest("base64url").slice(0, 12);
    const id = JSON.stringify(`${name}.${constructor}:${hash}`);
    source.replace(text, () => `var ${constructor} = $refresh.keep(${id}, () => ${create});`);
  }

  const imports = [...code.matchAll(importPattern)];
  const hooks = (code.match(/\buse[A-Z]\w*|\b(?:reactC|c)omponent\w*/g) ?? []).join();
  if (hooks) {
    const usesHook = (alias) => new RegExp(`\\b${alias}(\\.|\\[")use[A-Z]`).test(code);
    const sources = imports.filter(([, alias]) => usesHook(alias)).map(([, , module]) => module);
    source.append(`\n$refresh.setHooks(${quoted}, ${JSON.stringify(hooks)}, ${JSON.stringify(sources)});\n`);
  }
  for (const [text, alias, module] of imports) {
    if (module !== "React.Basic.Hooks") continue;
    source.replace(text, `import * as $hooks from "../${module}/index.js";\nconst ${alias} = $refresh.track(${quoted}, $hooks);`);
  }
  return source.hasChanged() ? addRuntime(source) : null;
}

export function refreshShim(code, id) {
  const source = new MagicString(code);
  for (const { 0: call, 1: create, 2: kind, index } of code.matchAll(/(__ps(?:Route|View)\.(\w*[cC]omponent))\(\)/g)) {
    const args = `${JSON.stringify(`${id}:${kind}`)}, ${create}`;
    source.update(index, index + call.length, `$refresh.own(${args})`);
    source.append(`\n$refresh.prepare(${args});`);
  }
  for (const { 0: call, 1: create, 2: kind, index } of code.matchAll(/(__opts\.(wrap|innerWrap|default\w*Component))\(\)/g)) {
    const args = `${JSON.stringify(`${id}:${kind}`)}, ${create}`;
    source.update(index, index + call.length, `$refresh.own(${args})`);
  }
  return source.hasChanged() ? addRuntime(source) : null;
}

export function refreshPlugin(paths) {
  let enabled;
  return {
    name: "vite-plugin-purescript-start:refresh",
    apply: "serve",
    enforce: "pre",
    applyToEnvironment: (environment) => environment.config.consumer === "client",
    resolveId: (id) => (id === RUNTIME ? `\0${RUNTIME}` : undefined),
    load: (id) => (id.split("?")[0] === `\0${RUNTIME}` ? fs.readFileSync(runtimeFile, "utf8") : undefined),
    async transform(code, id) {
      const file = normalizePath(id.split("?")[0]);
      const within = (folder) => file.startsWith(`${normalizePath(folder)}/`);
      const { output, shims } = paths();
      const routerShim = normalizePath(path.join(path.dirname(shims), "router.js"));
      const compiled = within(output) && path.basename(file) === "index.js";
      const isShim = (within(shims) && file.endsWith(".tsx")) || file === routerShim;
      if (!compiled && !isShim) return null;
      // Missing without `viteReact()`, or when hot updates are off.
      enabled ??= Boolean(await this.resolve("/@react-refresh"));
      if (!enabled) return null;
      return compiled
        ? refreshModule(code, path.basename(path.dirname(file)))
        : refreshShim(code, file === routerShim ? "router.js" : path.relative(shims, file));
    },
  };
}
