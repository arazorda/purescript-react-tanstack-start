// `vite dev`: compiles PureScript when it's saved, and updates the server and the browser
// once `purs` has written all its output.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { normalizePath } from "vite";

const run = (command, args, cwd, showProgress) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (showProgress) process.stderr.write(chunk);
    });
    child.on("error", (error) => reject(error.code === "ENOENT" ? new Error(`${command} isn't on the PATH`) : error));
    child.on("close", (code) => resolve({ code, output, stderr }));
  });

const describe = ({ filename, position, errorCode, message }) => {
  const place = [filename, position?.startLine, position?.startColumn].filter(Boolean).join(":");
  return `${place} ${errorCode}\n\n${message.trimEnd()}`;
};

// Vite removes the comment before `transform` gets the code.
const withoutSourceMap = (code) => code.replace(/^\/\/# sourceMappingURL=.*/m, "").trimEnd();

// Runs `action` once a burst of calls is over.
const settled = (action, delay) => {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(action, delay);
  };
};

/**
 * `paths()` returns `{ workspace, output, generated }`. `sync({ pursOnly })` writes the
 * generated files. `check()` throws if the sources contain unchecked code.
 */
export function createDevServer({ paths, spagoPackage, autoBuild, sync, check, invalidate }) {
  let sources = [];
  let sourcesChanged = true;
  let logger = console;
  let server;
  let failure;
  let failureShown = false;
  let everCompiled = !autoBuild;
  let compiling = false;
  let scheduled = false;
  let again = false;

  // The code (and stat signature) that each environment was last given.
  const loaded = {};
  const fileStat = (file) => {
    try {
      const st = fs.statSync(file);
      return { mtimeMs: st.mtimeMs, size: st.size };
    } catch {
      return null;
    }
  };

  const isOutput = (file) => normalizePath(file).startsWith(`${normalizePath(paths().output)}/`);
  const isLocal = (glob) => !glob.startsWith(".spago");
  const folders = () => {
    const fromSources = sources.filter(isLocal).map((glob) => path.resolve(paths().workspace, glob.split("*")[0]));
    return fromSources.length > 0 ? fromSources : [paths().source];
  };
  const configFiles = () => [
    ...new Set([
      paths().workspace,
      paths().root,
      ...folders().map((folder) => path.dirname(folder)),
    ].map((dir) => path.join(dir, "spago.yaml"))),
  ];

  const findSources = async (showProgress) => {
    const { workspace } = paths();
    const selected = spagoPackage ? ["-p", spagoPackage] : [];
    const { code, output, stderr } = await run("spago", ["sources", "--quiet", ...selected], workspace, showProgress);
    if (code !== 0) throw new Error(`spago sources failed:\n${output || stderr}`);
    sources = output.trim().split(/\r?\n/).filter(Boolean);
    const missing = () => sources.some((glob) => !isLocal(glob) && !fs.existsSync(path.resolve(workspace, glob.split("*")[0])));
    if (missing()) {
      // Downloads the packages, and then fails if the app has a type error.
      const install = await run("spago", ["install", ...selected], workspace, showProgress);
      if (missing()) throw new Error(`spago install failed:\n${install.output || install.stderr}`);
    }
    if (fs.existsSync(path.join(workspace, ".spago/BuildInfo.purs"))) sources.push(".spago/BuildInfo.purs");
    sourcesChanged = false;
    server?.watcher.add([...folders(), ...configFiles()]);
  };

  // `purs` itself, because `spago build` is slower. With other `--codegen` targets than
  // spago uses, each would recompile everything after the other.
  const runCompiler = async (showProgress) => {
    sync({ pursOnly: true });
    if (sourcesChanged) await findSources(showProgress);
    const { workspace, output: outputDir } = paths();
    // An absolute output path gives wrong paths in the source maps.
    const args = ["compile", "--codegen", "corefn,docs,js,sourcemaps", "--json-errors", "--output", path.relative(workspace, outputDir)];
    const { output, stderr } = await run("purs", [...args, ...sources], workspace, showProgress);
    if (!output.includes("{")) throw new Error(`purs compile failed:\n${(output || stderr).trim()}`);
    const { warnings, errors } = JSON.parse(output.slice(output.indexOf("{")));
    for (const warning of warnings) if (isLocal(warning.filename ?? "")) logger.warn(`\n${describe(warning)}`);
    if (again) return;
    if (errors.length === 0) {
      check();
      sync();
      return;
    }
    const [{ filename, position }] = errors;
    const loc = filename && { file: path.resolve(workspace, filename), line: position?.startLine ?? 1, column: position?.startColumn ?? 1 };
    return { message: errors.map(describe).join("\n\n"), loc };
  };

  const compile = async (showProgress) => {
    const found = await runCompiler(showProgress).catch(({ message, loc }) => ({ message, loc }));
    failure = found && { ...found, stack: "", plugin: "vite-plugin-purescript-start" };
    if (failure) logger.error(`\n${failure.message}`);
  };

  // Vite's client reloads the page at the first update after an error. An empty update
  // before the error counts as the first one, which keeps the page.
  const showFailure = (channel) => {
    channel.send({ type: "update", updates: [] });
    channel.send({ type: "error", err: failure });
    failureShown = true;
  };

  const refresh = () => {
    const { client, ...others } = server.environments;
    const readCache = new Map();
    const readNormalized = (file) => {
      if (!readCache.has(file)) {
        readCache.set(file, withoutSourceMap(fs.readFileSync(file, "utf8")));
      }
      return readCache.get(file);
    };
    const findChanges = ({ name, moduleGraph }) => {
      const files = loaded[name] ?? new Map();
      const changed = [];
      for (const [file, entry] of files) {
        const st = fileStat(file);
        if (!st) continue;
        if (entry.stat && st.mtimeMs === entry.stat.mtimeMs && st.size === entry.stat.size) continue;
        const nextCode = readNormalized(file);
        if (entry.code !== nextCode) {
          changed.push(file);
        } else {
          entry.stat = st;
        }
      }
      for (const file of changed) {
        files.delete(file);
        moduleGraph.onFileChange(normalizePath(file));
      }
      return changed;
    };
    const changes = findChanges(client);
    let reload = false;
    // The browser asks the server for data, so the server comes first.
    for (const environment of Object.values(others)) {
      const serverChanges = findChanges(environment);
      if (serverChanges.length > 0) environment.hot.send({ type: "full-reload" });
      // The page may show data from code that only runs on the server.
      if (serverChanges.some((file) => !changes.includes(file) && !loaded.client?.has(file))) reload = true;
    }
    if (reload) return client.hot.send({ type: "full-reload" });
    for (const file of changes) for (const module of client.moduleGraph.getModulesByFile(normalizePath(file)) ?? []) client.reloadModule(module);
  };

  const update = async () => {
    scheduled = false;
    again = false;
    compiling = true;
    await compile();
    compiling = false;
    if (again) return update();
    const { client } = server.environments;
    if (failure) return showFailure(client.hot);
    if (failureShown) client.hot.send({ type: "update", updates: [] });
    failureShown = false;
    refresh();
    if (!everCompiled) client.hot.send({ type: "full-reload" });
    everCompiled = true;
  };
  const updateSoon = settled(update, 20);
  const refreshSoon = settled(() => compiling || failure || refresh(), 100);

  const isWithin = (file, folder) => {
    const prefix = folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`;
    return file.startsWith(prefix);
  };

  const isSource = (file) => {
    if (file === paths().generated || !folders().some((folder) => isWithin(file, folder))) return false;
    return file.endsWith(".purs") || (file.endsWith(".js") && fs.existsSync(file.replace(/\.js$/, ".purs")));
  };

  return {
    async start() {
      sync();
      if (!autoBuild) return;
      await compile(true);
      everCompiled = !failure;
    },

    stylesChanged() {
      // During compilation the pending routes may import modules that do not exist yet.
      if (!scheduled && !compiling && !failure) sync();
    },

    load(environment, file, code) {
      if (!isOutput(file)) return;
      loaded[environment] ??= new Map();
      loaded[environment].set(file, { code: withoutSourceMap(code), stat: fileStat(file) });
    },

    configureServer(devServer) {
      server = devServer;
      logger = server.config.logger;
      if (!autoBuild) return;
      server.watcher.add([...folders(), ...configFiles()]);
      server.watcher.on("all", (_, changed) => {
        const file = path.resolve(changed);
        if (configFiles().includes(file)) {
          sourcesChanged = true;
          invalidate();
        } else if (isSource(file)) {
          invalidate(file);
        } else return;
        if (compiling) again = true;
        else {
          scheduled = true;
          updateSoon();
        }
      });
      server.environments.client.hot.on("vite:client:connect", (_, client) => failure && showFailure(client));
      // Until something has compiled there is no app to render, only the error overlay.
      server.middlewares.use((request, response, next) => {
        if (everCompiled || !request.headers.accept?.includes("text/html")) return next();
        response.writeHead(500, { "content-type": "text/html" });
        response.end(`<script type="module" src="${server.config.base}@vite/client"></script>`);
      });
    },

    // A build writes its files one by one. Without this, Vite would load a new module next
    // to an old one it depends on, or the output of a failed build. The refresh is for a
    // build by something else, such as `spago build` in a terminal or an editor.
    hotUpdate({ file }) {
      if (!isOutput(file)) return;
      refreshSoon();
      return [];
    },
  };
}
