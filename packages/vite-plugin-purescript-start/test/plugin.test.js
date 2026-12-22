import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseRouteSegment,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
} from "../src/routes.js";
import { transformPureScriptStart } from "../src/transform.js";
import { createServer } from "vite";
import { assertNoServerModulesInClientBundle, purescriptTanStackStart } from "../src/index.js";

describe("convention-based PureScript routes", () => {
  it("maps PureScript segment conventions (including Layout<Name>) to TanStack Router paths and IDs", () => {
    expect(parseRouteSegment("Root")).toMatchObject({ kind: "root", filePart: "__root", idPart: "__root__" });
    expect(parseRouteSegment("Index")).toMatchObject({ kind: "index", filePart: "index", urlPart: "" });
    expect(parseRouteSegment("AboutUs")).toMatchObject({ kind: "static", filePart: "about-us", urlPart: "about-us" });
    expect(parseRouteSegment("ParamPostId")).toMatchObject({ kind: "param", filePart: "$postId", urlPart: "$postId", param: "postId" });
    expect(parseRouteSegment("LayoutAuthenticated")).toMatchObject({
      kind: "layout",
      filePart: "_authenticated",
      idPart: "_authenticated",
      urlPart: "",
      param: null,
    });
    expect(parseRouteSegment("Splat")).toMatchObject({ kind: "splat", filePart: "$", urlPart: "$", param: "_splat" });
  });

  it("scans Routes, pairs *Search/*View/Layout*Context, generates Generated.Routes, shims, router.js, and start.js", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purs-ts-routes-"));
    try {
      const srcDir = path.join(tmp, "src");
      const outDir = path.join(tmp, "output");
      const shimDir = path.join(tmp, ".tanstack-purs/routes");

      fs.mkdirSync(path.join(srcDir, "Routes/Posts"), { recursive: true });
      fs.mkdirSync(path.join(srcDir, "Routes/Api"), { recursive: true });
      fs.mkdirSync(path.join(srcDir, "Routes/LayoutAuthenticated"), { recursive: true });

      fs.writeFileSync(path.join(srcDir, "Routes/Root.purs"), "module Routes.Root where\nroute :: CompiledRouteSpec\n");
      fs.writeFileSync(path.join(srcDir, "Routes/IndexSearch.purs"), "module Routes.IndexSearch where\ntype Search = { q :: String }\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Index.purs"), "module Routes.Index where\nroute = defineRouteWithSearch Routes.index {}\n");
      fs.writeFileSync(
        path.join(srcDir, "Routes/About.purs"),
        "module Routes.About where\nroute = defineStaticRoute Routes.about { component: c, lifecycle: defaultStaticLifecycle }\n"
      );
      fs.writeFileSync(path.join(srcDir, "Routes/Posts/ParamPostId.purs"), "module Routes.Posts.ParamPostId where\nroute = defineSplitRoute Routes.postsPostId {}\n");
      fs.writeFileSync(
        path.join(srcDir, "Routes/Posts/ParamPostIdView.purs"),
        "module Routes.Posts.ParamPostIdView where\nview = defineRouteView { component: c, pendingComponent: Nothing, notFoundComponent: Nothing, errorComponent: Nothing }\n"
      );
      fs.writeFileSync(
        path.join(srcDir, "Routes/LayoutAuthenticatedContext.purs"),
        "module Routes.LayoutAuthenticatedContext where\ntype Context r = ( user :: String | r )\n"
      );
      fs.writeFileSync(
        path.join(srcDir, "Routes/LayoutAuthenticated.purs"),
        "module Routes.LayoutAuthenticated where\nroute = defineLayoutRoute Routes.layoutAuthenticated {}\n"
      );
      fs.writeFileSync(
        path.join(srcDir, "Routes/LayoutAuthenticated/Dashboard.purs"),
        "module Routes.LayoutAuthenticated.Dashboard where\nroute = defineStaticRoute Routes.layoutAuthenticatedDashboard {}\n"
      );
      fs.writeFileSync(path.join(srcDir, "Routes/Api/Health.purs"), "module Routes.Api.Health where\napiRoute = defineApiRoute Routes.apiHealth {}\n");

      const { routes } = syncPureScriptRoutes({
        pursSrcDir: srcDir,
        pursOutputDir: outDir,
        shimRoutesDir: shimDir,
      });

      expect(routes.map((r) => `${r.routeId} -> ${r.routePath}`)).toEqual([
        "/about -> /about",
        "/api/health -> /api/health",
        "/ -> /",
        "/_authenticated -> /_authenticated",
        "/_authenticated/dashboard -> /dashboard",
        "/posts/$postId -> /posts/$postId",
        "__root__ -> __root__",
      ]);

      const genPurs = fs.readFileSync(path.join(srcDir, "Generated/Routes.purs"), "utf8");
      expect(genPurs).toContain("import Routes.IndexSearch as SearchIndex");
      expect(genPurs).toContain("import Routes.LayoutAuthenticatedContext as CtxLayoutAuthenticated");
      expect(genPurs).toContain('index :: RouteHandle "/" () SearchIndex.Search () SSRFull');
      expect(genPurs).toContain('layoutAuthenticated :: LayoutHandle "/_authenticated" () () (CtxLayoutAuthenticated.Context ()) SSRFull');
      expect(genPurs).toContain('layoutAuthenticatedDashboard :: RouteHandle "/dashboard" () Unit (CtxLayoutAuthenticated.Context ()) SSRFull');
      expect(genPurs).toContain('unsafeRouteHandle "/_authenticated/dashboard" "/dashboard"');

      // Pure static route shim references __psRoute ONLY inside RouteComponent -> full lazy split
      const aboutShim = fs.readFileSync(path.join(shimDir, "about.tsx"), "utf8");
      expect(aboutShim).toContain('createFileRoute("/about")');
      expect(aboutShim).not.toContain("__psRoute.loader");
      expect(aboutShim).not.toContain("loaderDeps");

      // Split route with *View.purs imports __psView separately & omits unused NotFoundComponent
      const postShim = fs.readFileSync(path.join(shimDir, "posts/$postId.tsx"), "utf8");
      expect(postShim).toContain('Routes.Posts.ParamPostIdView/index.js');
      expect(postShim).toContain("React.createElement(__psView.component(), null)");
      expect(postShim).not.toContain("notFoundComponent");
      expect(postShim).toContain("__psRoute.loaderDeps");

      // Pathless layout & child shims use TanStack layout IDs
      expect(fs.existsSync(path.join(shimDir, "_authenticated.tsx"))).toBe(true);
      const dashShim = fs.readFileSync(path.join(shimDir, "_authenticated/dashboard.tsx"), "utf8");
      expect(dashShim).toContain('createFileRoute("/_authenticated/dashboard")');

      // API route shim supports middleware & request access
      const apiShim = fs.readFileSync(path.join(shimDir, "api/health.tsx"), "utf8");
      expect(apiShim).toContain("request: ctx.request");
      expect(apiShim).toContain("__psApi.middleware");

      // Without Start.purs, no start.js is emitted
      expect(fs.existsSync(path.join(tmp, ".tanstack-purs/start.js"))).toBe(false);

      // Adding src/Router.purs, src/Start.purs, and src/styles.css wires all three automatically
      fs.writeFileSync(path.join(srcDir, "Router.purs"), "module Router (routerOptions) where\n");
      fs.writeFileSync(path.join(srcDir, "Start.purs"), "module Start (startOptions) where\n");
      fs.writeFileSync(path.join(srcDir, "styles.css"), "body { margin: 0; }\n");
      syncPureScriptRoutes({
        pursSrcDir: srcDir,
        pursOutputDir: outDir,
        shimRoutesDir: shimDir,
      });
      const customRouter = fs.readFileSync(path.join(tmp, ".tanstack-purs/router.js"), "utf8");
      expect(customRouter).toContain("Router/index.js");
      expect(customRouter).toContain("notFoundMode: __psRouterOpts.notFoundMode");

      expect(customRouter).toContain('["/about",false],["/",false],["/dashboard",false],["/api/health",true],["/posts/$postId",false]');

      const customStart = fs.readFileSync(path.join(tmp, ".tanstack-purs/start.js"), "utf8");
      expect(customStart).toContain("Start/index.js");
      expect(customStart).toContain("createCsrfMiddleware");
      expect(customStart).toContain("export const startInstance = createStart");

      const styledRootShim = fs.readFileSync(path.join(shimDir, "__root.tsx"), "utf8");
      expect(styledRootShim).toContain("styles.css?url");
      expect(styledRootShim).toContain('rel: "stylesheet"');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("throws a loud build error on mismatched RouteHandle (including inside restrictSSR)", () => {
    expect(() =>
      validateRouteHandleBinding(
        "module Routes.About where\nroute = defineStaticRoute Routes.index {}",
        {
          isRoot: false,
          moduleName: "Routes.About",
          absPath: "/app/src/Routes/About.purs",
          handleName: "about",
          routeId: "/about",
        }
      )
    ).toThrow(/Route handle mismatch in Routes\.About/);

    expect(() =>
      validateRouteHandleBinding(
        "module Routes.Widget where\nroute = defineClientOnlyRoute (restrictSSR SSRClientOnly Routes.about) {}",
        {
          isRoot: false,
          moduleName: "Routes.Widget",
          absPath: "/app/src/Routes/Widget.purs",
          handleName: "widget",
          routeId: "/widget",
        }
      )
    ).toThrow(/Route handle mismatch in Routes\.Widget/);
  });
});

describe("transformPureScriptStart AST rewriter & safety guards", () => {
  it("rewrites createServerFn GET with Wire dictionary encoding", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var getTime = TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET)(wireString)(TanStack_Start_ServerFn.GET.value)({
  handler: myHandler
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain('import { createServerFn } from "@tanstack/react-start";');
    expect(res.code).toContain(
      'createServerFn({ method: "GET" }).handler(async () => TanStack_Start_ServerFn.runServerMToWirePromise((wireString).toWire)(myHandler)())'
    );
  });

  it("rewrites createValidatedServerFn POST with inline validator, Wire encoding, and handler", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var createNote = TanStack_Start_ServerFn.createValidatedServerFn(TanStack_Start_ServerFn.isHttpMethodPOST)(wireIn)(wireOut)(TanStack_Start_ServerFn.POST.value)({
  inputValidator: decodeNote,
  handler: saveNote
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain(
      'createServerFn({ method: "POST" }).validator((raw) => TanStack_Start_ServerFn.runValidatorOrThrow(decodeNote)(raw)).handler(async (ctx) => TanStack_Start_ServerFn.runServerMToWirePromise((wireOut).toWire)((saveNote)(ctx))())'
    );
  });

  it("rewrites POST-only createFormServerFn and createFormServerFnWithMiddleware", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var uploadForm = TanStack_Start_ServerFn.createFormServerFn(wireOut)({
  formValidator: parseForm,
  handler: saveForm
});
export var authForm = TanStack_Start_ServerFn.createFormServerFnWithMiddleware(wireOut)({
  middleware: authChain,
  formValidator: parseForm,
  handler: saveAuthForm
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain(
      'createServerFn({ method: "POST" }).validator((raw) => TanStack_Start_ServerFn.runFormValidatorOrThrow(parseForm)(raw)).handler(async (ctx) => TanStack_Start_ServerFn.runServerMToWirePromise((wireOut).toWire)((saveForm)(ctx))())'
    );
    expect(res.code).toContain(
      'createServerFn({ method: "POST" }).middleware(authChain).validator((raw) => TanStack_Start_ServerFn.runFormValidatorOrThrow(parseForm)(raw)).handler(async (ctx) => TanStack_Start_ServerFn.runServerMToWirePromise((wireOut).toWire)((saveAuthForm)(ctx))())'
    );
  });

  it("rewrites createFunctionMiddleware and createRequestMiddleware using runMiddlewareServer", () => {
    const input = `
import * as TanStack_Start_Middleware from "../TanStack.Start.Middleware/index.js";
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var authMw = TanStack_Start_Middleware.createFunctionMiddleware({
  server: authImpl
});
export var reqMw = TanStack_Start_Middleware.createRequestMiddleware({
  server: reqImpl
});
export var secretFn = TanStack_Start_ServerFn.createServerFnWithMiddleware(TanStack_Start_ServerFn.isHttpMethodGET)(wireOut)(TanStack_Start_ServerFn.GET.value)({
  middleware: authChain,
  handler: secretHandler
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain('import { createMiddleware, createServerFn } from "@tanstack/react-start";');
    expect(res.code).toContain('createMiddleware({ type: "function" }).server(async ({ next, context }) => TanStack_Start_Middleware.runMiddlewareServer(');
    expect(res.code).toContain('createMiddleware({ type: "request" }).server(async ({ next, context }) => TanStack_Start_Middleware.runMiddlewareServer(');
    expect(res.code).toContain('createServerFn({ method: "GET" }).middleware(authChain).handler(');
  });

  it("rewrites PureScript compiler-hoisted dictionary partial applications across multiple ServerFns", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
var createServerFn = TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET);
export var fnA = createServerFn(wireString)(TanStack_Start_ServerFn.GET.value)({
  handler: handlerA
});
export var fnB = createServerFn(wireInt)(TanStack_Start_ServerFn.GET.value)({
  handler: handlerB
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Multi/index.js");
    expect(res).not.toBeNull();
    expect(res.code).not.toContain("var createServerFn =");
    expect(res.code).toContain(
      'createServerFn({ method: "GET" }).handler(async () => TanStack_Start_ServerFn.runServerMToWirePromise((wireString).toWire)(handlerA)())'
    );
    expect(res.code).toContain(
      'createServerFn({ method: "GET" }).handler(async () => TanStack_Start_ServerFn.runServerMToWirePromise((wireInt).toWire)(handlerB)())'
    );
  });

  it("rewrites createIsomorphicFn, createServerOnlyFn, and createClientOnlyFn", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var envLabel = TanStack_Start_ServerFn.createIsomorphicFn({
  server: serverLabel,
  client: clientLabel
});
export var readSecret = TanStack_Start_ServerFn.createServerOnlyFn(secretReader);
export var readDom = TanStack_Start_ServerFn.createClientOnlyFn(domReader);
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain("createIsomorphicFn().server(serverLabel).client(clientLabel)");
    expect(res.code).toContain("createServerOnlyFn(");
    expect(res.code).toContain("createClientOnlyFn(");
  });

  it("FAILS LOUDLY when createServerFn receives a non-literal spec variable", () => {
    const bad = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
var mySpec = { handler: myHandler };
export var badFn = TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET)(wireString)(TanStack_Start_ServerFn.GET.value)(mySpec);
`;
    expect(() => transformPureScriptStart(bad, "/app/output/Bad/index.js")).toThrow(
      /must receive an inline record literal/
    );
  });

  it("FAILS LOUDLY when createServerFn is aliased or partially applied", () => {
    const aliased = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var alias = TanStack_Start_ServerFn.createServerFn;
`;
    expect(() => transformPureScriptStart(aliased, "/app/output/Aliased/index.js")).toThrow(
      /Unrewritten reference to `createServerFn`/
    );
  });

  it("FAILS LOUDLY when createServerFn is not assigned directly to a variable", () => {
    const inline = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export function make() {
  return [TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET)(wireString)(TanStack_Start_ServerFn.GET.value)({ handler: myHandler })];
}
`;
    expect(() => transformPureScriptStart(inline, "/app/output/Inline/index.js")).toThrow(
      /must be directly assigned to a top-level value/
    );
  });

  it("rejects TanStack.Start.Server, user Server.* / *.Server modules, and node:* in client chunks", () => {
    expect(() =>
      assertNoServerModulesInClientBundle(
        ["/app/output/Routes.Index/index.js", "/app/output/TanStack.Start.Server/index.js"],
        "index.js"
      )
    ).toThrow(/Server-only module leaked into client bundle/);

    expect(() =>
      assertNoServerModulesInClientBundle(
        ["/app/output/Server.SecretStore/index.js"],
        "index.js"
      )
    ).toThrow(/Server-only module leaked into client bundle/);

    expect(() =>
      assertNoServerModulesInClientBundle(
        ["/app/output/App.Db.Server/index.js"],
        "index.js"
      )
    ).toThrow(/Server-only module leaked into client bundle/);

    expect(() =>
      assertNoServerModulesInClientBundle(["node:fs"], "index.js")
    ).toThrow(/Server-only module leaked into client bundle/);

    expect(() =>
      assertNoServerModulesInClientBundle(
        ["/app/output/Routes.Index/index.js", "/app/output/TanStack.Router.Route/index.js"],
        "index.js"
      )
    ).not.toThrow();
  });
});

describe("route generation regressions", () => {
  function fixture(run) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "purs-route-regression-"));
    const src = path.join(root, "src");
    const shims = path.join(root, "generated/routes");
    const write = (file, body) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, body);
    };
    const route = (name, body) => write(path.join(src, "Routes", name + ".purs"), body);
    const sync = () => syncPureScriptRoutes({
      pursSrcDir: src, pursOutputDir: path.join(root, "output"), shimRoutesDir: shims,
    });
    try {
      run({ root, src, shims, write, route, sync });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it("keeps lifecycle updates despite line breaks, comments, and misleading literals", () => {
    fixture(({ route, sync, shims }) => {
      for (const separator of [" ", "\n    ", " -- defaults\n    ", " {- nested {- comment -} -} "]) {
        route("Guarded", `
-- lifecycle: defaultStaticLifecycle }
text = "lifecycle: defaultStaticLifecycle }"
route = defineStaticRoute Routes.guarded
  { component: page
  , lifecycle: defaultStaticLifecycle${separator}{ beforeLoad = Just guard }
  }`);
        sync();
        const shim = fs.readFileSync(path.join(shims, "guarded.tsx"), "utf8");
        expect(shim).toContain("__psRoute.beforeLoad");
        expect(shim).toContain("__psRoute.headers");
      }
    });
  });

  it("propagates explicit restrictions through layouts and regular ancestors", () => {
    fixture(({ route, sync, src }) => {
      route("Blog", "route = defineRoute (restrictSSR SSRDataOnly Routes.blog) {}");
      route("Blog/LayoutAuth", "route = defineLayoutRoute (R.restrictLayoutSSR R.SSRClientOnly Routes.blogLayoutAuth) {}");
      route("Blog/LayoutAuth/Posts", "route = defineStaticRoute Routes.blogLayoutAuthPosts {}");
      route("Blog/LayoutAuth/Posts/Index", "route = defineStaticRoute Routes.blogLayoutAuthPostsIndex {}");
      sync();
      const handles = fs.readFileSync(path.join(src, "Generated/Routes.purs"), "utf8");
      expect(handles).toMatch(/blogLayoutAuth :: LayoutHandle .* SSRDataOnly\n/);
      expect(handles).toMatch(/blogLayoutAuthPostsIndex :: RouteHandle .* SSRClientOnly\n/);
    });
  });

  it("refuses to guess the effective mode of an indirect parent", () => {
    fixture(({ route, sync }) => {
      route("Blog", "route = makePage (restrictSSR SSRClientOnly Routes.blog)");
      route("Blog/Index", "route = defineStaticRoute Routes.blogIndex {}");
      expect(sync).toThrow(/Cannot infer SSR for Routes.Blog/);
    });
  });

  it("only removes stale generated files and refuses to overwrite handwritten routes", () => {
    fixture(({ root, src, route, write, sync, shims }) => {
      const manual = path.join(shims, "nested/manual.tsx");
      const start = path.join(root, "generated/start.js");
      const generated = path.join(shims, "old.tsx");
      write(manual, "manual route");
      write(start, "manual entry");
      route("Old", "route = defineStaticRoute Routes.old {}");
      sync();
      expect(fs.existsSync(generated)).toBe(true);
      fs.unlinkSync(path.join(src, "Routes/Old.purs"));
      sync();
      expect(fs.existsSync(generated)).toBe(false);
      expect(fs.readFileSync(start, "utf8")).toBe("manual entry");
      expect(fs.readFileSync(manual, "utf8")).toBe("manual route");
      route("Nested/Manual", "route = defineStaticRoute Routes.nestedManual {}");
      expect(sync).toThrow(/Refusing to overwrite/);
      expect(fs.readFileSync(manual, "utf8")).toBe("manual route");
    });
  });
});

describe("development rebuilds", () => {
  // Compiles src/Message.purs into out/Message/index.js the way purs-backend-es does: the
  // output passes through a broken state, and a second step completes it.
  const compiler = `
import fs from "node:fs";
fs.appendFileSync("builds.log", "build\\n");
const text = fs.readFileSync("src/Message.purs", "utf8").trim();
fs.mkdirSync("out/Message", { recursive: true });
fs.writeFileSync("out/Message/index.js", "export const message = ");
await new Promise((done) => setTimeout(done, 300));
if (text === "broken") {
  console.error("Compiler error");
  process.exit(1);
}
fs.writeFileSync("out/Message/index.js", "export const message = " + JSON.stringify(text) + ";");
`;

  const custom = { buildCommand: "node compile.mjs && echo done >> finished.log" };

  async function devServer(run, options = custom) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "purs-build-command-")));
    const write = (file, body) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), body);
    };
    write("compile.mjs", compiler);
    write("src/Message.purs", "first");
    write("bin/spago", `#!/bin/sh\n${custom.buildCommand}\n`);
    fs.chmodSync(path.join(root, "bin/spago"), 0o755);
    vi.stubEnv("PATH", path.join(root, "bin") + path.delimiter + process.env.PATH);
    const errors = [];
    const server = await createServer({
      root,
      configFile: false,
      customLogger: {
        info() {}, warn() {}, warnOnce() {}, clearScreen() {},
        hasErrorLogged: () => false, hasWarned: false,
        error: (message) => errors.push(message),
      },
      server: { port: 0, host: "127.0.0.1" },
      plugins: [
        purescriptTanStackStart({
          pursOutputDir: "out",
          ...options,
        }),
      ],
    });
    let socket;
    try {
      await server.listen();
      const { port } = server.httpServer.address();
      const reloads = [];
      socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${server.config.webSocketToken}`, "vite-hmr");
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      socket.onmessage = async ({ data }) => {
        if (JSON.parse(data).type === "full-reload") reloads.push(await browserModule());
      };
      const browserModule = async () =>
        (await fetch(`http://127.0.0.1:${port}/out/Message/index.js`)).text();
      const serverModule = async () =>
        (await server.environments.ssr.runner.import("/out/Message/index.js")).message;
      const lines = (file) => {
        const full = path.join(root, file);
        return fs.existsSync(full) ? fs.readFileSync(full, "utf8").trim().split("\n").length : 0;
      };
      await run({ write, errors, reloads, browserModule, serverModule, lines });
    } finally {
      socket?.close();
      await server.close();
      vi.unstubAllEnvs();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it.each([["buildCommand", custom], ["spago build", {}]])("%s reloads once, on complete output", async (_, options) => {
    await devServer(async ({ write, reloads, browserModule, serverModule, lines }) => {
      expect(lines("finished.log")).toBe(1);
      expect(await browserModule()).toContain('"first"');
      expect(await serverModule()).toBe("first");

      write("src/Message.purs", "second");
      await vi.waitFor(() => expect(reloads).toHaveLength(1), { timeout: 5000 });
      expect(reloads[0]).toContain('"second"');
      expect(await serverModule()).toBe("second");
      expect(lines("finished.log")).toBe(2);

      // Watcher events for the output can arrive after the build.
      await new Promise((done) => setTimeout(done, 500));
      expect(reloads).toHaveLength(1);
    }, options);
  }, 15000);

  it("reports a failed rebuild, does not reload, and recovers", async () => {
    await devServer(async ({ write, errors, reloads, browserModule, lines }) => {
      await browserModule();
      write("src/Message.purs", "broken");
      await vi.waitFor(() => expect(errors.join()).toMatch(/buildCommand .* failed with exit code 1/), { timeout: 5000 });
      await new Promise((done) => setTimeout(done, 500));
      expect(reloads).toHaveLength(0);
      expect(lines("builds.log")).toBe(2);

      write("src/Message.purs", "fixed");
      await vi.waitFor(() => expect(reloads).toHaveLength(1), { timeout: 5000 });
      expect(reloads[0]).toContain('"fixed"');
    });
  }, 15000);

  it("stops startup when the first build fails", () => {
    const plugin = purescriptTanStackStart({ buildCommand: "exit 3" });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "purs-build-command-"));
    try {
      expect(() => plugin.config({ root })).toThrow(/buildCommand "exit 3" failed with exit code 3/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
    expect(() => purescriptTanStackStart({ buildCommand: " " })).toThrow(/non-empty string/);
  });
});
