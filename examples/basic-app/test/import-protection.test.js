import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { build } from "vite";
import { purescriptTanStackStart } from "vite-plugin-purescript-start";

const root = path.join(import.meta.dirname, ".leak");
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

// The output of an app whose page uses a server helper outside a server function.
it.each(["Server.Db", "App.Server", "TanStack.Start.Server"])("fails the build, and names the importer, when %s reaches the browser", async (serverModule) => {
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write("src/Routes/Root.purs", "route = defineRootRoute Routes.root {}");
  write("src/Routes/Index.purs", "route = defineRoute Routes.index {}");
  write("output/Routes.Root/index.js", "export const route = { component: () => () => null };");
  write("output/Routes.Index/index.js", 'import * as Auth from "../Fns.Auth/index.js";\nexport const route = { component: () => () => Auth.user };');
  write("output/Fns.Auth/index.js", `import * as Server from "../${serverModule}/index.js";\nexport const user = Server.getCookie("user");`);
  write(`output/${serverModule}/index.js`, "export const getCookie = (name) => globalThis.cookies[name];");

  await expect(build({ root, configFile: false, logLevel: "silent", plugins: [purescriptTanStackStart({ pursOutputDir: "output", autoBuild: false })] }))
    .rejects.toThrow(/Importer: output\/Fns\.Auth\/index\.js/);
});

it("allows purs-backend-es hoisted MonadServer helpers inside createPublicGetFn/createServerFn without tripping client import protection", async () => {
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write("src/Routes/Root.purs", "route = defineRootRoute Routes.root {}");
  write("src/Routes/Index.purs", "route = defineRoute Routes.index {}");
  write("output-es/TanStack.Start.Server/index.js", "export const runPublicServerMToWirePromise = () => () => () => () => () => Promise.resolve('ok');");
  write("output-es/TanStack.Start.ServerFn/index.js", "export const createPublicGetFn = () => {}; export const createServerFn = () => {}; export const GET = {}; export const runServerMToWirePromise = () => () => () => Promise.resolve('ok');");
  write("output-es/TanStack.Start.ServerM/index.js", "export const monadServerPublicServerM = {}; export const monadServerServerM = {};");
  write("output-es/Server.Database/index.js", "export const getDatabase = () => () => 'SECRET_DB_CONN';");
  write("output-es/Functions.Catalogue/index.js", [
    'import * as Server$dDatabase from "../Server.Database/index.js";',
    'import * as TanStack$dStart$dServerFn from "../TanStack.Start.ServerFn/index.js";',
    'import * as TanStack$dStart$dServerM from "../TanStack.Start.ServerM/index.js";',
    'const getDatabase = /* #__PURE__ */ Server$dDatabase.getDatabase(TanStack$dStart$dServerM.monadServerPublicServerM);',
    'const getDatabase1 = /* #__PURE__ */ Server$dDatabase.getDatabase(TanStack$dStart$dServerM.monadServerServerM);',
    'const wireString = {};',
    'const getCatalogue = /* #__PURE__ */ TanStack$dStart$dServerFn.createPublicGetFn()()(wireString)({ cacheHeaders: () => [], handler: () => getDatabase });',
    'const getAdmin = /* #__PURE__ */ TanStack$dStart$dServerFn.createServerFn()()()(wireString)(TanStack$dStart$dServerFn.GET)({ handler: () => getDatabase1 });',
    'export { getAdmin, getCatalogue, getDatabase, getDatabase1 };',
  ].join("\n"));
  write("output/Functions.Catalogue/corefn.json", JSON.stringify({
    moduleName: ["Functions", "Catalogue"],
    exports: ["getCatalogue", "getAdmin"],
    reExports: {},
  }));
  write("output-es/Routes.Root/index.js", "export const route = { component: () => () => null };");
  write("output-es/Routes.Index/index.js", 'import * as Cat from "../Functions.Catalogue/index.js";\nexport const route = { component: () => () => (Cat.getCatalogue && Cat.getAdmin ? null : null) };');

  await expect(
    build({ root, configFile: false, logLevel: "silent", plugins: [purescriptTanStackStart({ pursOutputDir: "output-es", autoBuild: false })] })
  ).resolves.toBeDefined();

  const clientAssets = fs.readdirSync(path.join(root, "dist/client/assets")).filter((f) => f.endsWith(".js"));
  for (const f of clientAssets) {
    const code = fs.readFileSync(path.join(root, "dist/client/assets", f), "utf8");
    expect(code).not.toContain("SECRET_DB_CONN");
    expect(code).not.toContain("Server.Database");
  }
});

it("still fails client import protection when a Server.* module leaks into an auto-split single-file route's view", async () => {
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write("src/Routes/Root.purs", "route = defineRootRoute Routes.root {}");
  write(
    "src/Routes/Index.purs",
    "route = defineRoute Routes.index defaultRoute { component = c, head = Just h }"
  );
  write("output-es/TanStack.Router.Route/index.js", "export const defaultRoute = {}; export const defineRoute = () => (cfg) => cfg;");
  write("output-es/Generated.Routes/index.js", "export const index = {};");
  write("output-es/Server.Db/index.js", 'export const secret = "LEAKED_DB_SECRET";');
  write("output-es/Routes.Root/index.js", "export const route = { component: () => () => null };");
  write(
    "output-es/Routes.Index/index.js",
    [
      'import * as Server$dDb from "../Server.Db/index.js";',
      'import * as Generated$dRoutes from "../Generated.Routes/index.js";',
      'import * as TanStack$dRouter$dRoute from "../TanStack.Router.Route/index.js";',
      'const route = TanStack$dRouter$dRoute.defineRoute(Generated$dRoutes.index)({',
      '  ...TanStack$dRouter$dRoute.defaultRoute,',
      '  head: () => () => ({ meta: [] }),',
      '  component: () => () => Server$dDb.secret,',
      '});',
      'export { route };',
    ].join("\n")
  );

  await expect(
    build({ root, configFile: false, logLevel: "silent", plugins: [purescriptTanStackStart({ pursOutputDir: "output-es", autoBuild: false })] })
  ).rejects.toThrow(/Server\.Db/);
});
