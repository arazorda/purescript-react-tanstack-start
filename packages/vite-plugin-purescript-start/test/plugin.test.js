import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseRouteSegment,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
} from "../src/routes.js";
import { transformPureScriptStart } from "../src/transform.js";
import { assertNoServerModulesInClientBundle } from "../src/index.js";

describe("convention-based PureScript routes", () => {
  it("maps PureScript segment conventions to TanStack Router paths and params", () => {
    expect(parseRouteSegment("Root")).toMatchObject({ kind: "root", filePart: "__root" });
    expect(parseRouteSegment("Index")).toMatchObject({ kind: "index", filePart: "index", urlPart: "" });
    expect(parseRouteSegment("AboutUs")).toMatchObject({ kind: "static", filePart: "about-us", urlPart: "about-us" });
    expect(parseRouteSegment("ParamPostId")).toMatchObject({ kind: "param", filePart: "$postId", urlPart: "$postId", param: "postId" });
    expect(parseRouteSegment("Splat")).toMatchObject({ kind: "splat", filePart: "$", urlPart: "$", param: "_splat" });
  });

  it("scans Routes/**/*.purs, pairs *Search.purs, and generates typed Generated.Routes.purs + shims", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purs-ts-routes-"));
    try {
      const srcDir = path.join(tmp, "src");
      const outDir = path.join(tmp, "output");
      const shimDir = path.join(tmp, ".tanstack-purs/routes");

      fs.mkdirSync(path.join(srcDir, "Routes/Posts"), { recursive: true });
      fs.mkdirSync(path.join(srcDir, "Routes/Api"), { recursive: true });

      fs.writeFileSync(path.join(srcDir, "Routes/Root.purs"), "module Routes.Root where\nroute :: CompiledRouteSpec\n");
      fs.writeFileSync(path.join(srcDir, "Routes/IndexSearch.purs"), "module Routes.IndexSearch where\ntype Search = { q :: String }\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Index.purs"), "module Routes.Index where\nroute = defineRouteWithSearch Routes.index {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Posts/ParamPostId.purs"), "module Routes.Posts.ParamPostId where\nroute = defineRoute Routes.postsPostId {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Api/Health.purs"), "module Routes.Api.Health where\napiRoute = defineApiRoute Routes.apiHealth {}\n");

      const { routes } = syncPureScriptRoutes({
        pursSrcDir: srcDir,
        pursOutputDir: outDir,
        shimRoutesDir: shimDir,
      });

      expect(routes.map((r) => r.routePath)).toEqual([
        "/api/health",
        "/",
        "/posts/$postId",
        "__root__",
      ]);

      const genPurs = fs.readFileSync(path.join(srcDir, "Generated/Routes.purs"), "utf8");
      expect(genPurs).toContain("import Routes.IndexSearch as SearchIndex");
      expect(genPurs).toContain('index :: RouteHandle "/" () SearchIndex.Search');
      expect(genPurs).toContain('postsPostId :: RouteHandle "/posts/$postId" ( postId :: String ) Unit');
      expect(genPurs).toContain('apiHealth :: RouteHandle "/api/health" () Unit');

      const rootShim = fs.readFileSync(path.join(shimDir, "__root.tsx"), "utf8");
      expect(rootShim).toContain("createRootRoute");

      const postShim = fs.readFileSync(path.join(shimDir, "posts/$postId.tsx"), "utf8");
      expect(postShim).toContain('createFileRoute("/posts/$postId")');
      expect(postShim).toContain('if (__psRoute.routePath !== "/posts/$postId")');

      const apiShim = fs.readFileSync(path.join(shimDir, "api/health.tsx"), "utf8");
      expect(apiShim).toContain('if (__psApi.routePath !== "/api/health")');

      const defaultRouter = fs.readFileSync(path.join(tmp, ".tanstack-purs/router.js"), "utf8");
      expect(defaultRouter).toContain("createRouter");
      expect(defaultRouter).not.toContain("Router/index.js");

      // Adding src/Router.purs wires routerOptions automatically
      fs.writeFileSync(path.join(srcDir, "Router.purs"), "module Router (routerOptions) where\n");
      syncPureScriptRoutes({
        pursSrcDir: srcDir,
        pursOutputDir: outDir,
        shimRoutesDir: shimDir,
      });
      const customRouter = fs.readFileSync(path.join(tmp, ".tanstack-purs/router.js"), "utf8");
      expect(customRouter).toContain("Router/index.js");
      expect(customRouter).toContain("__psRouterOpts.defaultPreload");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("throws a loud build error when a route module binds the wrong RouteHandle", () => {
    expect(() =>
      validateRouteHandleBinding(
        "module Routes.About where\nroute = defineStaticRoute Routes.index {}",
        {
          isRoot: false,
          moduleName: "Routes.About",
          absPath: "/app/src/Routes/About.purs",
          handleName: "about",
          routePath: "/about",
        }
      )
    ).toThrow(/Route handle mismatch in Routes\.About/);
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

  it("rewrites createFunctionMiddleware and createServerFnWithMiddleware", () => {
    const input = `
import * as TanStack_Start_Middleware from "../TanStack.Start.Middleware/index.js";
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var authMw = TanStack_Start_Middleware.createFunctionMiddleware({
  server: authImpl
});
export var secretFn = TanStack_Start_ServerFn.createServerFnWithMiddleware(TanStack_Start_ServerFn.isHttpMethodGET)(wireOut)(TanStack_Start_ServerFn.GET.value)({
  middleware: authChain,
  handler: secretHandler
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain('import { createMiddleware, createServerFn } from "@tanstack/react-start";');
    expect(res.code).toContain('createMiddleware({ type: "function" }).server(');
    expect(res.code).toContain("context: context ?? {}");
    expect(res.code).toContain('createServerFn({ method: "GET" }).middleware(authChain).handler(');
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

  it("rejects server-only modules in client bundle chunks", () => {
    expect(() =>
      assertNoServerModulesInClientBundle(
        ["/app/output/Routes.Index/index.js", "/app/output/TanStack.Start.Server/index.js"],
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
