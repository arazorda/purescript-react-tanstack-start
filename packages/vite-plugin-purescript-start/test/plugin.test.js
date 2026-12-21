import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseRouteSegment,
  scanPureScriptRoutes,
  renderGeneratedRoutesPurs,
  renderTanStackRouteShim,
  syncPureScriptRoutes,
} from "../src/routes.js";
import { transformPureScriptStart } from "../src/transform.js";

describe("convention-based PureScript routes", () => {
  it("maps PureScript segment conventions to TanStack Router paths and params", () => {
    expect(parseRouteSegment("Root")).toMatchObject({ kind: "root", filePart: "__root" });
    expect(parseRouteSegment("Index")).toMatchObject({ kind: "index", filePart: "index", urlPart: "" });
    expect(parseRouteSegment("AboutUs")).toMatchObject({ kind: "static", filePart: "about-us", urlPart: "about-us" });
    expect(parseRouteSegment("ParamPostId")).toMatchObject({ kind: "param", filePart: "$postId", urlPart: "$postId", param: "postId" });
    expect(parseRouteSegment("Splat")).toMatchObject({ kind: "splat", filePart: "$", urlPart: "$", param: "_splat" });
  });

  it("scans Routes/**/*.purs and generates typed Generated.Routes.purs + shims", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purs-ts-routes-"));
    try {
      const srcDir = path.join(tmp, "src");
      const outDir = path.join(tmp, "output");
      const shimDir = path.join(tmp, ".tanstack-purs/routes");

      fs.mkdirSync(path.join(srcDir, "Routes/Posts"), { recursive: true });
      fs.mkdirSync(path.join(srcDir, "Routes/Api"), { recursive: true });

      fs.writeFileSync(path.join(srcDir, "Routes/Root.purs"), "module Routes.Root where\nroute :: CompiledRouteSpec\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Index.purs"), "module Routes.Index where\nroute :: CompiledRouteSpec\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Posts/ParamPostId.purs"), "module Routes.Posts.ParamPostId where\nroute :: CompiledRouteSpec\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Api/Health.purs"), "module Routes.Api.Health where\napiRoute :: CompiledApiRouteSpec\n");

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
      expect(genPurs).toContain('index :: RouteHandle "/" () Unit');
      expect(genPurs).toContain('postsPostId :: RouteHandle "/posts/$postId" ( postId :: String ) Unit');
      expect(genPurs).toContain('apiHealth :: RouteHandle "/api/health" () Unit');

      const rootShim = fs.readFileSync(path.join(shimDir, "__root.tsx"), "utf8");
      expect(rootShim).toContain("createRootRoute");
      expect(rootShim).toContain("Routes.Root/index.js");

      const postShim = fs.readFileSync(path.join(shimDir, "posts/$postId.tsx"), "utf8");
      expect(postShim).toContain('createFileRoute("/posts/$postId")');
      expect(postShim).toContain("Routes.Posts.ParamPostId/index.js");

      const apiShim = fs.readFileSync(path.join(shimDir, "api/health.tsx"), "utf8");
      expect(apiShim).toContain('createFileRoute("/api/health")');
      expect(apiShim).toContain("server: {");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("transformPureScriptStart AST rewriter", () => {
  it("rewrites createServerFn GET into canonical @tanstack/react-start chain", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var getTime = TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET)()(TanStack_Start_ServerFn.GET.value)({
  handler: myHandler
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain('import { createServerFn } from "@tanstack/react-start";');
    expect(res.code).toContain('createServerFn({ method: "GET" }).handler(async () => TanStack_Start_ServerFn.runServerMToPromise(myHandler)())');
  });

  it("rewrites createValidatedServerFn POST with inline inputValidator and handler", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var createNote = TanStack_Start_ServerFn.createValidatedServerFn(TanStack_Start_ServerFn.isHttpMethodPOST)()()(TanStack_Start_ServerFn.POST.value)({
  inputValidator: decodeNote,
  handler: saveNote
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain('createServerFn({ method: "POST" }).validator((raw) => TanStack_Start_ServerFn.runValidatorOrThrow(decodeNote)(raw)).handler(async (ctx) => TanStack_Start_ServerFn.runServerMToPromise((saveNote)(ctx))())');
  });

  it("rewrites createFunctionMiddleware and createValidatedServerFnWithMiddleware", () => {
    const input = `
import * as TanStack_Start_Middleware from "../TanStack.Start.Middleware/index.js";
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var authMw = TanStack_Start_Middleware.createFunctionMiddleware({
  server: authImpl
});
export var secretFn = TanStack_Start_ServerFn.createServerFnWithMiddleware(TanStack_Start_ServerFn.isHttpMethodGET)()(TanStack_Start_ServerFn.GET.value)({
  middleware: authChain,
  handler: secretHandler
});
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain('import { createMiddleware, createServerFn } from "@tanstack/react-start";');
    expect(res.code).toContain('createMiddleware({ type: "function" }).server(');
    expect(res.code).toContain('createServerFn({ method: "GET" }).middleware(TanStack_Start_Middleware.toRawMiddlewareArray(authChain)).handler(');
  });

  it("rewrites createIsomorphicFn and createServerOnlyFn", () => {
    const input = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var envLabel = TanStack_Start_ServerFn.createIsomorphicFn({
  server: serverLabel,
  client: clientLabel
});
export var readSecret = TanStack_Start_ServerFn.createServerOnlyFn(secretReader);
`;
    const res = transformPureScriptStart(input, "/app/output/App.Fns/index.js");
    expect(res).not.toBeNull();
    expect(res.code).toContain("createIsomorphicFn().server(serverLabel).client(clientLabel)");
    expect(res.code).toContain("createServerOnlyFn(");
  });
});
