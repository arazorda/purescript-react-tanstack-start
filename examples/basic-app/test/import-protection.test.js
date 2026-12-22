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
