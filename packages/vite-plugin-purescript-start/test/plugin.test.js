import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createRouteCache,
  parseRouteSegment,
  syncPureScriptRoutes,
  validateRouteHandleBinding,
} from "../src/routes.js";
import { runCli } from "../src/cli.js";
import { checkSources } from "../src/strict.js";
import { transformPureScriptStart } from "../src/transform.js";
import { build, createBuilder, createServer } from "vite";
import {
  annotateClientPureStartCalls,
  importProtection,
  isPureCompiledPureScriptModule,
  mergeImportProtection,
  purescriptTanStackStart,
  splitPureScriptRouteModule,
} from "../src/index.js";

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

      fs.writeFileSync(path.join(srcDir, "Routes/Root.purs"), "module Routes.Root where\nroute = defineRootRoute Routes.root defaultRootRoute {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/IndexSearch.purs"), "module Routes.IndexSearch where\ntype Search = { q :: String }\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Index.purs"), "module Routes.Index where\nroute = defineRoute Routes.index {}\n");
      fs.writeFileSync(
        path.join(srcDir, "Routes/About.purs"),
        "module Routes.About where\nroute = defineRoute Routes.about defaultRoute { component = c }\n"
      );
      fs.writeFileSync(path.join(srcDir, "Routes/Posts/ParamPostId.purs"), "module Routes.Posts.ParamPostId where\nroute = defineSplitRoute Routes.postsPostId {}\n");
      fs.writeFileSync(
        path.join(srcDir, "Routes/Posts/ParamPostIdView.purs"),
        "module Routes.Posts.ParamPostIdView where\nview = defineRouteView defaultRouteView { component = c }\n"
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
        "module Routes.LayoutAuthenticated.Dashboard where\nroute = defineRoute Routes.layoutAuthenticatedDashboard {}\n"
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
      expect(genPurs).toContain("root :: RootHandle Unit () SSRFull");
      expect(genPurs).toContain('index :: RouteHandle "/" () SearchIndex.Search () () SSRFull');
      expect(genPurs).toContain('layoutAuthenticated :: LayoutHandle "/_authenticated" () Unit () (CtxLayoutAuthenticated.Context ()) SSRFull');
      expect(genPurs).toContain('layoutAuthenticatedDashboard :: RouteHandle "/dashboard" () Unit (CtxLayoutAuthenticated.Context ()) () SSRFull');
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
      expect(customRouter).toContain("notFoundMode: __opts.notFoundMode");
      expect(customRouter).toContain('typeof __psRouterOpts === "function"');
      expect(customRouter).toContain("import.meta.env.SSR && __opts.dehydrate");
      expect(customRouter).toContain("import.meta.env.SSR && __opts.ssrNonce");

      expect(customRouter).toContain('["/about",false],["/",false],["/dashboard",false],["/api/health",true],["/posts/$postId",false]');

      const customStart = fs.readFileSync(path.join(tmp, ".tanstack-purs/start.js"), "utf8");
      expect(customStart).toContain("Start/index.js");
      expect(customStart).toContain("createCsrfMiddleware");
      expect(customStart).toContain("export const startInstance = createStart");

      const styledRootShim = fs.readFileSync(path.join(shimDir, "__root.tsx"), "utf8");
      expect(styledRootShim).toContain("styles.css?url");
      expect(styledRootShim).toContain('rel: "stylesheet"');
      expect(styledRootShim).toContain("__psRoute.serverMiddleware");

      // Explicit `stylesheets` supports local paths & bare package specifiers, and `[]` disables auto-discovery
      fs.writeFileSync(path.join(srcDir, "index.css"), "h1 { color: red; }\n");
      syncPureScriptRoutes({
        pursSrcDir: srcDir,
        pursOutputDir: outDir,
        shimRoutesDir: shimDir,
        stylesheets: ["src/index.css", "@fontsource/inter/index.css"],
        projectRoot: tmp,
      });
      const customStyleShim = fs.readFileSync(path.join(shimDir, "__root.tsx"), "utf8");
      expect(customStyleShim).toContain("index.css?url");
      expect(customStyleShim).toContain('"@fontsource/inter/index.css?url"');
      expect(customStyleShim).not.toContain("styles.css?url");

      syncPureScriptRoutes({
        pursSrcDir: srcDir,
        pursOutputDir: outDir,
        shimRoutesDir: shimDir,
        stylesheets: [],
        projectRoot: tmp,
      });
      const noStyleShim = fs.readFileSync(path.join(shimDir, "__root.tsx"), "utf8");
      expect(noStyleShim).not.toContain("__psStyleLinks");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("merges user tanstackStart.importProtection without dropping Server.* or node: guards", () => {
    const base = {
      behavior: "error",
      include: [/output\//],
      client: { specifiers: [/^node:/], files: ["**/*.server.*"] },
    };
    const merged = mergeImportProtection(base, {
      client: { specifiers: ["my-secret-sdk"], files: ["**/db.*"] },
    });
    expect(merged.client.specifiers).toEqual([/^node:/, "my-secret-sdk"]);
    expect(merged.client.files).toEqual(["**/*.server.*", "**/db.*"]);
    expect(merged.include).toEqual([/output\//]);
  });

  it("validates the stylesheets plugin option and preserves nested paths in importProtection patterns", () => {
    expect(() => purescriptTanStackStart({ stylesheets: "src/app.css" })).toThrow(/stylesheets must be an array/);
    expect(() => purescriptTanStackStart({ stylesheets: [""] })).toThrow(/stylesheets must be an array/);

    const prot = importProtection([".tanstack-purs/es", "../../output-es", "output"]);
    expect(prot.include.some((re) => re.test("/app/.tanstack-purs/es/routes/index.tsx"))).toBe(true);
    expect(prot.include.some((re) => re.test("/app/node_modules/lodash-es/es/index.js"))).toBe(false);
    expect(prot.include.some((re) => re.test("/workspace/output-es/Routes.Index/index.js"))).toBe(true);

    // Broadened foreign[^/]*\.js pattern matches multi-chunk foreign files in Server.* / *.Server
    const serverFileRe = prot.client.files.find((f) => f instanceof RegExp);
    expect(serverFileRe.test("/workspace/output/Server.Db/index.js")).toBe(true);
    expect(serverFileRe.test("/workspace/output/Server.Db/foreign.js")).toBe(true);
    expect(serverFileRe.test("/workspace/output/Server.Db/foreign-chunk.js")).toBe(true);
    expect(serverFileRe.test("/workspace/output/App.Server/foreign_1.js")).toBe(true);
    expect(serverFileRe.test("/workspace/output/Client.View/foreign.js")).toBe(false);
  });

  it("supports `purs-start sync` CLI (full sync and --purs-only) and PURS_START_SKIP_BUILD=1", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purs-ts-cli-"));
    try {
      const appDir = path.join(tmp, "apps/web");
      fs.writeFileSync(path.join(tmp, "spago.yaml"), "workspace: {}\n");
      fs.mkdirSync(path.join(appDir, "src/Routes"), { recursive: true });
      fs.writeFileSync(
        path.join(appDir, "src/Routes/Index.purs"),
        "module Routes.Index where\nroute = defineRoute Routes.index defaultRoute {}\n"
      );

      // --purs-only generates Generated/Routes.purs without .tanstack-purs shims
      const resOnly = runCli(["sync", "--root", appDir, "--purs-only"]);
      expect(resOnly.command).toBe("sync");
      expect(fs.existsSync(path.join(appDir, "src/Generated/Routes.purs"))).toBe(true);
      expect(fs.existsSync(path.join(appDir, ".tanstack-purs/routes/index.tsx"))).toBe(false);

      // Full sync via subprocess CLI generates shims pointing at workspace/output
      const cliPath = path.resolve(import.meta.dirname, "../src/cli.js");
      execFileSync(process.execPath, [cliPath, "sync", "--root", appDir, "--stylesheet", "@fontsource/inter/index.css"], { stdio: "pipe" });
      expect(fs.existsSync(path.join(appDir, ".tanstack-purs/routes/index.tsx"))).toBe(true);

      // `purs-start check` runs strict checks standalone and supports --allow
      expect(runCli(["check", "--root", appDir])).toEqual({ command: "check", ok: true });
      fs.writeFileSync(path.join(appDir, "src/Bad.purs"), "module Bad where\nx = unsafeCoerce 1\n");
      expect(() => runCli(["check", "--root", appDir])).toThrow(/unsafeCoerce/);
      expect(runCli(["check", "--root", appDir, "--allow", "Bad"])).toEqual({ command: "check", ok: true });
      fs.unlinkSync(path.join(appDir, "src/Bad.purs"));

      // Unknown command throws cleanly
      expect(() => runCli(["unknown"])).toThrow(/Unknown command/);

      // PURS_START_SKIP_BUILD=1 skips buildCommand while still running sync() and check()
      vi.stubEnv("PURS_START_SKIP_BUILD", "1");
      try {
        const [plugin] = purescriptTanStackStart({ buildCommand: "exit 42" });
        await plugin.config({ root: appDir }, { command: "build" });
        expect(() => plugin.buildApp()).not.toThrow();
      } finally {
        vi.unstubAllEnvs();
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports RootContext, path-bearing parent *Context, layout *Search, and explicit routePattern (dotted & breakout routes)", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purs-ts-v3-"));
    try {
      const srcDir = path.join(tmp, "src");
      const outDir = path.join(tmp, "output");
      const shimDir = path.join(tmp, ".tanstack-purs/routes");

      fs.mkdirSync(path.join(srcDir, "Routes/Org/ParamOrgId"), { recursive: true });
      fs.mkdirSync(path.join(srcDir, "Routes/LayoutApp"), { recursive: true });

      fs.writeFileSync(path.join(srcDir, "Routes/RootContext.purs"), "module Routes.RootContext where\ntype Context (r :: Row Type) = ( theme :: String | r )\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Root.purs"), "module Routes.Root where\nroute = defineRootRoute Routes.root {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Org/ParamOrgIdContext.purs"), "module Routes.Org.ParamOrgIdContext where\ntype Context r = ( org :: String | r )\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Org/ParamOrgId.purs"), "module Routes.Org.ParamOrgId where\nroute = defineParentRoute (restrictSSR SSRDataOnly $ Routes.orgOrgId) {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Org/ParamOrgId/Settings.purs"), "module Routes.Org.ParamOrgId.Settings where\nroute = defineRoute Routes.orgOrgIdSettings {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Org/ParamOrgId/Index.purs"), "module Routes.Org.ParamOrgId.Index where\nroute = defineRoute Routes.orgOrgIdIndex {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/LayoutAppSearch.purs"), "module Routes.LayoutAppSearch where\ntype Search = { tab :: String }\n");
      fs.writeFileSync(path.join(srcDir, "Routes/LayoutApp.purs"), "module Routes.LayoutApp where\nroute = defineLayoutRoute Routes.layoutApp {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Robots.purs"), 'module Routes.Robots where\nroutePattern = "/robots.txt"\napiRoute = defineApiRoute Routes.robots {}\n');
      fs.writeFileSync(path.join(srcDir, "Routes/DoubleDash.purs"), 'module Routes.DoubleDash where\nroutePattern = "/my--route.txt"\napiRoute = defineApiRoute Routes.doubleDash {}\n');
      fs.writeFileSync(path.join(srcDir, "Routes/OgImage.purs"), 'module Routes.OgImage where\nroutePattern = "/og/$slug.png"\napiRoute = defineApiRoute Routes.ogImage {}\n');
      fs.writeFileSync(path.join(srcDir, "Routes/PostsStandalone.purs"), 'module Routes.PostsStandalone where\nroutePattern = "/posts_/new"\nroute = defineRoute Routes.postsStandalone {}\n');
      fs.writeFileSync(path.join(srcDir, "Routes/OrgCustomChild.purs"), 'module Routes.OrgCustomChild where\nroutePattern = "/org/$orgId/billing"\nroute = defineRoute Routes.orgCustomChild {}\n');
      fs.writeFileSync(path.join(srcDir, "Routes/PathlessCustom.purs"), 'module Routes.PathlessCustom where\nroutePattern = "/_app/custom"\nroute = defineRoute Routes.pathlessCustom {}\n');
      fs.writeFileSync(path.join(srcDir, "Routes/PostsTrailingIndex.purs"), 'module Routes.PostsTrailingIndex where\nroutePattern = "/posts/"\nroute = defineRoute Routes.postsTrailingIndex {}\n');

      syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir });

      const genPurs = fs.readFileSync(path.join(srcDir, "Generated/Routes.purs"), "utf8");
      expect(genPurs).toContain("root :: RootHandle Unit (CtxRoot.Context ()) SSRFull");
      expect(genPurs).toContain('orgOrgId :: RouteHandle "/org/$orgId" ( orgId :: String ) Unit (CtxRoot.Context ()) (CtxOrgParamOrgId.Context ()) SSRFull');
      expect(genPurs).toContain('orgOrgIdSettings :: RouteHandle "/org/$orgId/settings" ( orgId :: String ) Unit (CtxRoot.Context (CtxOrgParamOrgId.Context ())) () SSRDataOnly');
      expect(genPurs).toContain('orgOrgIdIndex :: RouteHandle "/org/$orgId" ( orgId :: String ) Unit (CtxRoot.Context (CtxOrgParamOrgId.Context ())) () SSRDataOnly');
      expect(genPurs).toContain('orgCustomChild :: RouteHandle "/org/$orgId/billing" ( orgId :: String ) Unit (CtxRoot.Context (CtxOrgParamOrgId.Context ())) () SSRDataOnly');
      expect(genPurs).toContain('layoutApp :: LayoutHandle "/_app" () SearchLayoutApp.Search (CtxRoot.Context ()) () SSRFull');
      expect(genPurs).toContain('robots :: RouteHandle "/robots.txt" () Unit (CtxRoot.Context ()) () SSRFull');
      expect(genPurs).toContain('doubleDash :: RouteHandle "/my--route.txt" () Unit (CtxRoot.Context ()) () SSRFull');
      expect(genPurs).toContain('ogImage :: RouteHandle "/og/{$slug}.png" ( slug :: String ) Unit (CtxRoot.Context ()) () SSRFull');
      expect(genPurs).toContain('postsStandalone :: RouteHandle "/posts/new" () Unit (CtxRoot.Context ()) () SSRFull');
      expect(genPurs).toContain('unsafeRouteHandle "/posts_/new" "/posts/new"');
      expect(genPurs).toContain('pathlessCustom :: RouteHandle "/custom" () Unit (CtxRoot.Context ()) () SSRFull');
      expect(genPurs).toContain('unsafeRouteHandle "/_app/custom" "/custom"');
      expect(genPurs).toContain('unsafeRouteHandle "/posts/" "/posts"');

      expect(fs.existsSync(path.join(shimDir, "robots[.]txt.tsx"))).toBe(true);
      expect(fs.existsSync(path.join(shimDir, "my--route[.]txt.tsx"))).toBe(true);
      expect(fs.existsSync(path.join(shimDir, "og/{$slug}[.]png.tsx"))).toBe(true);
      expect(fs.existsSync(path.join(shimDir, "posts_/new.tsx"))).toBe(true);
      expect(fs.existsSync(path.join(shimDir, "_app/custom.tsx"))).toBe(true);
      expect(fs.existsSync(path.join(shimDir, "posts/index.tsx"))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects duplicate routePattern/routeId collisions and invalid Start.purs defineStart wiring", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purs-ts-v3-err-"));
    try {
      const srcDir = path.join(tmp, "src");
      const outDir = path.join(tmp, "output");
      const shimDir = path.join(tmp, ".tanstack-purs/routes");
      fs.mkdirSync(path.join(srcDir, "Routes"), { recursive: true });
      fs.writeFileSync(path.join(srcDir, "Routes/Index.purs"), "module Routes.Index where\nroute = defineRoute Routes.index {}\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Home.purs"), 'module Routes.Home where\nroutePattern = "/"\nroute = defineRoute Routes.home {}\n');
      expect(() => syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir })).toThrow(/both map to route "\/"/);

      fs.unlinkSync(path.join(srcDir, "Routes/Home.purs"));
      fs.writeFileSync(
        path.join(srcDir, "Start.purs"),
        "module Start (startOptions, startContext) where\nimport TanStack.Start (defaultStartOptions, defineStart)\nstart = defineStart defaultStartOptions\nstartOptions = start.options\nstartContext = start.context\n"
      );
      expect(() => syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir })).not.toThrow();

      fs.writeFileSync(
        path.join(srcDir, "Start.purs"),
        "module Start where\nimport TanStack.Start (defaultStartOptions, defineStart, defineStartOptions)\nfake = defineStart defaultStartOptions\nstartOptions = defineStartOptions defaultStartOptions\n"
      );
      expect(() => syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir })).toThrow(
        /startOptions.*bound directly/
      );
      fs.unlinkSync(path.join(srcDir, "Start.purs"));

      // Reject unmatched `$` tokens, empty routePattern, and routePattern on Root/Layout*
      fs.writeFileSync(path.join(srcDir, "Routes/BadDollar.purs"), 'module Routes.BadDollar where\nroutePattern = "/price/$100"\nroute = defineRoute Routes.badDollar {}\n');
      expect(() => syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir })).toThrow(/valid parameter name/);
      fs.unlinkSync(path.join(srcDir, "Routes/BadDollar.purs"));

      fs.writeFileSync(path.join(srcDir, "Routes/EmptyPat.purs"), 'module Routes.EmptyPat where\nroutePattern = ""\nroute = defineRoute Routes.emptyPat {}\n');
      expect(() => syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir })).toThrow(/Invalid routePattern/);
      fs.unlinkSync(path.join(srcDir, "Routes/EmptyPat.purs"));

      fs.writeFileSync(path.join(srcDir, "Routes/LayoutBad.purs"), 'module Routes.LayoutBad where\nroutePattern = "/_bad"\nroute = defineLayoutRoute Routes.layoutBad {}\n');
      expect(() => syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir })).toThrow(/routePattern is not supported/);
      fs.unlinkSync(path.join(srcDir, "Routes/LayoutBad.purs"));

      // Parent relocated via routePattern must NOT leak context to old directory children
      fs.mkdirSync(path.join(srcDir, "Routes/Moved"), { recursive: true });
      fs.writeFileSync(path.join(srcDir, "Routes/MovedContext.purs"), "module Routes.MovedContext where\ntype Context r = ( moved :: Boolean | r )\n");
      fs.writeFileSync(path.join(srcDir, "Routes/Moved.purs"), 'module Routes.Moved where\nroutePattern = "/elsewhere"\nroute = defineParentRoute Routes.moved {}\n');
      fs.writeFileSync(path.join(srcDir, "Routes/Moved/Child.purs"), "module Routes.Moved.Child where\nroute = defineRoute Routes.movedChild {}\n");
      syncPureScriptRoutes({ pursSrcDir: srcDir, pursOutputDir: outDir, shimRoutesDir: shimDir });
      const relocatedGen = fs.readFileSync(path.join(srcDir, "Generated/Routes.purs"), "utf8");
      expect(relocatedGen).toContain('movedChild :: RouteHandle "/moved/child" () Unit () () SSRFull');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("throws a loud build error on mismatched RouteHandle (including inside restrictSSR)", () => {
    expect(() =>
      validateRouteHandleBinding(
        "module Routes.About where\nroute = defineRoute Routes.index {}",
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

    expect(() =>
      validateRouteHandleBinding(
        "module Routes.Api.Admin.Drafts.ParamId where\napiRoute = defineApiRoute Routes.apiAdminDraftsParamId {}",
        {
          isRoot: false,
          moduleName: "Routes.Api.Admin.Drafts.ParamId",
          absPath: "/app/src/Routes/Api/Admin/Drafts/ParamId.purs",
          segments: ["Api", "Admin", "Drafts", "ParamId"],
          handleName: "apiAdminDraftsId",
          routeId: "/api/admin/drafts/$id",
        }
      )
    ).toThrow(/must use handle "apiAdminDraftsId".*`Param` prefixes are stripped/);
  });
});

describe("server functions that TanStack Start could not split", () => {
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

  it("FAILS LOUDLY when createServerFn is assigned to a local variable inside a function", () => {
    const localVar = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export function make() {
  var localFn = TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET)(wireString)(TanStack_Start_ServerFn.GET.value)({ handler: myHandler });
  return localFn;
}
`;
    expect(() => transformPureScriptStart(localVar, "/app/output/Local/index.js")).toThrow(
      /must be directly assigned to a top-level value/
    );
  });

  it("rewrites middleware with request?.signal fallback, serverFnMeta handlerType, and ignores POST-named Wire dicts", () => {
    const src = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
import * as TanStack_Start_Middleware from "../TanStack.Start.Middleware/index.js";
export var mwFn = TanStack_Start_Middleware.createFunctionMiddleware({ server: fnServer });
export var mwReq = TanStack_Start_Middleware.createRequestMiddleware({ server: reqServer });
export var getPost = TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET)(dictRow)(dictOpts)(POST.wireItem)(TanStack_Start_ServerFn.GET.value)({ handler: myHandler });
`;
    const { code } = transformPureScriptStart(src, "/app/output/Mw/index.js");
    expect(code).toContain("signal ?? request?.signal ?? new AbortController().signal");
    expect(code).toContain('serverFnMeta ? "serverFn" : "router"');
    expect(code).toContain('new URL(request.url, "http://localhost").pathname');
    expect(code).toContain("runRequestMiddlewareServer(__isServerFn)");
    expect(code).toContain("runLiftedRequestMiddlewareServer");
    expect(code).toContain('createServerFn({ method: "GET" })');

    // Fast path: importing callServerFn without any create* primitives skips transformation
    const callerOnly = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export const callIt = TanStack_Start_ServerFn.callServerFn;
`;
    expect(transformPureScriptStart(callerOnly, "/app/output/Caller/index.js")).toBeNull();
  });

  it("rewrites createPublicGetFn with server bridge import and rejects middleware / missing cacheHeaders", () => {
    const src = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var getCatalog = TanStack_Start_ServerFn.createPublicGetFn(dictRow)(dictOpts)(wireString)({
  cacheHeaders: myCacheHeaders,
  notFoundCacheHeaders: my404Headers,
  inputValidator: myValidator,
  handler: myHandler
});
`;
    const { code } = transformPureScriptStart(src, "/app/output/Catalog/index.js");
    expect(code).toContain('import * as __tss_Server from "../TanStack.Start.Server/index.js";');
    expect(code).toContain('createServerFn({ method: "GET" })');
    expect(code).toContain(".validator((raw) => TanStack_Start_ServerFn.runValidatorOrThrow(myValidator)(raw))");
    expect(code).toContain("__tss_Server.runPublicServerMToWirePromise(wireString)(myCacheHeaders)(my404Headers)((myHandler)({ data: ctx.data }))()");

    const missingHeaders = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var bad = TanStack_Start_ServerFn.createPublicGetFn(dictRow)(dictOpts)(wireString)({ handler: myHandler });
`;
    expect(() => transformPureScriptStart(missingHeaders, "/app/output/Bad/index.js")).toThrow(/cacheHeaders/);

    const withMw = `
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
export var bad = TanStack_Start_ServerFn.createPublicGetFn(dictRow)(dictOpts)(wireString)({ cacheHeaders: () => [], middleware: mw, handler: myHandler });
`;
    expect(() => transformPureScriptStart(withMw, "/app/output/Bad/index.js")).toThrow(/does not allow `middleware`/);
  });

  it("prunes dead purs-backend-es hoisted server exports on client while keeping pure exports, server builds, and real leaks intact", () => {
    const src = `
import * as Server$dDatabase from "../Server.Database/index.js";
import * as TanStack$dStart$dServerFn from "../TanStack.Start.ServerFn/index.js";
import * as TanStack$dStart$dServerM from "../TanStack.Start.ServerM/index.js";
const getDatabase = /* #__PURE__ */ Server$dDatabase.getDatabase(TanStack$dStart$dServerM.monadServerPublicServerM);
const fetchHelper = slug => getDatabase(slug);
const defaultLimit = 20;
const pureHelper = x => x + 1;
const formatCount = n => pureHelper(n);
const getCatalogue = /* #__PURE__ */ TanStack$dStart$dServerFn.createPublicGetFn()()(wireString)({
  cacheHeaders: () => [],
  handler: v => fetchHelper(defaultLimit)
});
export { defaultLimit, fetchHelper, formatCount, getCatalogue, getDatabase, pureHelper };
`;

    // Server environment: keep all purs-backend-es exports untouched
    const serverOut = transformPureScriptStart(src, "/app/output-es/Functions.Catalogue/index.js", {
      isClient: false,
      pureScriptExports: ["getCatalogue", "defaultLimit", "formatCount"],
    });
    expect(serverOut.code).toContain("export { defaultLimit, fetchHelper, formatCount, getCatalogue, getDatabase, pureHelper };");

    // Client environment WITH corefn/PureScript exports: prune getDatabase & fetchHelper, keep pure exports & pureHelper
    const clientWithCoreFn = transformPureScriptStart(src, "/app/output-es/Functions.Catalogue/index.js", {
      isClient: true,
      pureScriptExports: ["getCatalogue", "defaultLimit", "formatCount"],
    });
    expect(clientWithCoreFn.code).toContain("export { defaultLimit, formatCount, getCatalogue, pureHelper };");

    // Client environment WITHOUT corefn fallback: prune server-dependent hoisted bindings (getDatabase, fetchHelper),
    // keep pure values (defaultLimit, formatCount, pureHelper)
    const clientNoCoreFn = transformPureScriptStart(src, "/app/output-es/Functions.Catalogue/index.js", {
      isClient: true,
    });
    expect(clientNoCoreFn.code).toContain("export { defaultLimit, formatCount, getCatalogue, pureHelper };");

    // Real server leak NOT used inside a server handler must remain exported so import protection fails the build
    const leakSrc = `
import * as Server$dDatabase from "../Server.Database/index.js";
import * as TanStack$dStart$dServerFn from "../TanStack.Start.ServerFn/index.js";
const leaked = Server$dDatabase.getSecret();
const getCatalogue = TanStack$dStart$dServerFn.createPublicGetFn()()(wireString)({
  cacheHeaders: () => [],
  handler: v => "ok"
});
export { getCatalogue, leaked };
`;
    const leakNoCoreFn = transformPureScriptStart(leakSrc, "/app/output-es/Functions.Leak/index.js", {
      isClient: true,
    });
    expect(leakNoCoreFn.code).toContain("export { getCatalogue, leaked };");

    const leakWithCoreFn = transformPureScriptStart(leakSrc, "/app/output-es/Functions.Leak/index.js", {
      isClient: true,
      pureScriptExports: ["getCatalogue", "leaked"],
    });
    expect(leakWithCoreFn.code).toContain("export { getCatalogue, leaked };");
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

  it("escapes reserved handles and preserves case-sensitive parameter labels", () => {
    fixture(({ route, sync, src }) => {
      route("Class", "route = defineRoute Routes.class_ {}");
      route("Blog", 'routePattern = "/blog/$Slug"\nroute = defineRoute Routes.blog {}');
      sync();
      const handles = fs.readFileSync(path.join(src, "Generated/Routes.purs"), "utf8");
      expect(handles).toContain('class_ :: RouteHandle "/class"');
      expect(handles).toContain('blog :: RouteHandle "/blog/$Slug" ( "Slug" :: String )');
    });
  });

  it("rejects repeated parameters in conventional and custom paths", () => {
    fixture(({ route, sync }) => {
      route("Users/ParamId/Posts/ParamId", "route = defineRoute Routes.usersIdPostsId {}");
      expect(sync).toThrow(/Duplicate parameter name/);
    });
    fixture(({ route, sync }) => {
      route("Blog", 'routePattern = "/$id/{$id}.png"\nroute = defineRoute Routes.blog {}');
      expect(sync).toThrow(/Duplicate parameter name/);
    });
  });

  // A page that is loaded lazily as a whole can't have hooks that run before it loads.
  it("finds every hook next to `component`", () => {
    fixture(({ route, sync, shims }) => {
      for (const [config, lazy] of [
        ['{ component = page "}, beforeLoad = Just" }', true],
        ["{ component = \\_ -> page { title: a, list: [ b, c ] } -- , beforeLoad\n  }", true],
        ["{ component = page, beforeLoad = Just guard }", false],
        ["{ component = page }\n    { beforeLoad = Just guard }", false],
        ["{ component = page } {- nested {- comment -} -} { beforeLoad = Just guard }", false],
        ["{ component = a --> page, beforeLoad = Just guard }", false],
        ["{ component = localPage }\n  where\n  localPage = page", true],
      ]) {
        route("Guarded", `route = defineRoute Routes.guarded defaultRoute\n  ${config}\n\npage = 1`);
        sync();
        const shim = fs.readFileSync(path.join(shims, "guarded.tsx"), "utf8");
        expect([config, !shim.includes("__psRoute.beforeLoad")]).toEqual([config, lazy]);
      }

      // defineClientOnlyRoute with inline restrictSSR lazy-splits while keeping static `ssr: false`
      route("ClientWidget", "route = defineClientOnlyRoute (restrictSSR SSRClientOnly Routes.clientWidget) defaultRoute { component = page }");
      sync();
      const cwShim = fs.readFileSync(path.join(shims, "client-widget.tsx"), "utf8");
      expect(cwShim).toContain("ssr: false,");
      expect(cwShim).not.toContain("__psRoute.ssr");
      expect(cwShim).not.toContain("__psRoute.loader");
    });
  });

  it("ranks constrained inline-param API routes ahead of bare param pages in router.js", () => {
    fixture(({ root, route, write, sync }) => {
      write(path.join(root, "src/Router.purs"), "module Router (routerOptions) where\n");
      route("Api/ParamId", "route = defineRoute Routes.apiId {}");
      route("ApiJson", 'routePattern = "/api/$id.json"\napiRoute = defineApiRoute Routes.apiJson {}');
      sync();
      const routerJs = fs.readFileSync(path.join(root, "generated/router.js"), "utf8");
      expect(routerJs.indexOf('["/api/{$id}.json",true]')).toBeGreaterThan(-1);
      expect(routerJs.indexOf('["/api/{$id}.json",true]')).toBeLessThan(routerJs.indexOf('["/api/$id",false]'));
    });
  });

  it("propagates explicit restrictions through layouts and regular ancestors", () => {
    fixture(({ route, sync, src }) => {
      route("Blog", "route = defineRoute (restrictSSR SSRDataOnly Routes.blog) {}");
      route("Blog/LayoutAuth", "route = defineLayoutRoute (R.restrictLayoutSSR R.SSRClientOnly Routes.blogLayoutAuth) {}");
      route("Blog/LayoutAuth/Posts", "route = defineRoute Routes.blogLayoutAuthPosts {}");
      route("Blog/LayoutAuth/Posts/Index", "route = defineRoute Routes.blogLayoutAuthPostsIndex {}");
      sync();
      const handles = fs.readFileSync(path.join(src, "Generated/Routes.purs"), "utf8");
      expect(handles).toMatch(/blogLayoutAuth :: LayoutHandle .* SSRDataOnly\n/);
      expect(handles).toMatch(/blogLayoutAuthPostsIndex :: RouteHandle .* SSRClientOnly\n/);
    });
  });

  it("refuses to guess the effective mode of an indirect parent", () => {
    fixture(({ route, sync }) => {
      route("Blog", "route = makePage (restrictSSR SSRClientOnly Routes.blog)");
      route("Blog/Index", "route = defineRoute Routes.blogIndex {}");
      expect(sync).toThrow(/Cannot infer SSR for Routes.Blog/);
    });
  });

  it.each([
    ["a helper module", { Page: "route = page", Helpers: "help = 1" }, /Routes\.Helpers has no `route`/],
    ["a view without its route", { PagView: "view = page" }, /Routes\.PagView belongs to Routes\.Pag, which doesn't exist/],
    ["two routes with one handle", { "Posts/New": "route = page", PostsNew: "route = page" }, /both be `postsNew`/],
  ])("explains %s", (_, files, message) => {
    fixture(({ route, sync }) => {
      for (const [name, body] of Object.entries(files)) route(name, body);
      expect(sync).toThrow(message);
    });
  });

  it("keeps a page whose name ends like a companion module", () => {
    fixture(({ route, sync, shims }) => {
      route("UserSearch", "type Search = {}\nroute = defineRoute Routes.userSearch {}");
      sync();
      expect(fs.readdirSync(shims, { recursive: true }).join()).toMatch(/user/);
    });
  });

  it("uses a view's pending component that isn't written as `Just` and null-guards it", () => {
    fixture(({ route, sync, shims }) => {
      route("Page", "route = defineRoute Routes.page {}");
      route("PageView", "view = defineRouteView defaultRouteView { component = page, pendingComponent = spinner, notFoundComponent =\n  Nothing }");
      sync();
      const shim = fs.readFileSync(path.join(shims, "page.tsx"), "utf8");
      expect(shim).toContain("pendingComponent");
      expect(shim).toContain("__psView.pendingComponent\n    ? React.createElement(__psView.pendingComponent(), null)\n    : null");
      expect(shim).not.toContain("notFoundComponent");
    });
  });

  it("reuses the prepared route scan and updates only affected shims after compilation", () => {
    fixture(({ root, src, route, write, shims }) => {
      const cache = createRouteCache(src);
      const sync = (pursOnly = false) => syncPureScriptRoutes({
        pursSrcDir: src, pursOutputDir: path.join(root, "output"), shimRoutesDir: shims, pursOnly,
      }, cache);
      route("Root", "route = defineRootRoute Routes.root {}");
      route("Page", "route = defineRoute Routes.page {}");
      route("Other", "route = defineRoute Routes.other {}");
      const first = sync();
      const page = path.join(shims, "page.tsx");
      const other = path.join(shims, "other.tsx");
      const view = path.join(src, "Routes/PageView.purs");
      const read = vi.spyOn(fs, "readFileSync");
      try {
        cache.invalidate(path.join(src, "Message.purs"));
        expect(sync(true).routes).toBe(first.routes);
        sync();
        write(view, "view = defineRouteView defaultRouteView { component = page }");
        cache.invalidate(view);
        const pending = sync(true);
        expect(fs.readFileSync(page, "utf8")).not.toContain("Routes.PageView/index.js");
        expect(sync().routes).toBe(pending.routes);
        expect(fs.readFileSync(page, "utf8")).toContain("Routes.PageView/index.js");
        expect(read.mock.calls.filter(([file]) => file === view)).toHaveLength(1);
        expect(read.mock.calls.some(([file]) => file === other || file === path.join(src, "Routes/Other.purs"))).toBe(false);
      } finally {
        read.mockRestore();
      }
      fs.unlinkSync(view);
      cache.invalidate(view);
      route("Page", 'routePattern = "/moved"\nroute = defineRoute Routes.page {}');
      cache.invalidate(path.join(src, "Routes/Page.purs"));
      sync();
      expect(fs.existsSync(page)).toBe(false);
      expect(fs.readFileSync(path.join(shims, "moved.tsx"), "utf8")).not.toContain("Routes.PageView/index.js");
      write(path.join(src, "styles.css"), "body {}");
      sync();
      expect(fs.readFileSync(path.join(shims, "__root.tsx"), "utf8")).toContain("styles.css?url");
      const router = path.join(src, "Router.purs");
      const generatedRouter = path.join(root, "generated/router.js");
      write(router, "routerOptions = {}");
      cache.invalidate(router);
      sync();
      expect(fs.readFileSync(generatedRouter, "utf8")).toContain("__psRouterOpts");
      fs.unlinkSync(router);
      cache.invalidate(router);
      sync();
      expect(fs.readFileSync(generatedRouter, "utf8")).not.toContain("__psRouterOpts");
    });
  });

  it("recovers from invalid edits and recomputes inherited context for cached children", () => {
    fixture(({ root, src, route, shims }) => {
      const cache = createRouteCache(src);
      const sync = () => syncPureScriptRoutes({
        pursSrcDir: src, pursOutputDir: path.join(root, "output"), shimRoutesDir: shims,
      }, cache);
      route("Docs", "route = defineParentRoute Routes.docs {}");
      route("Docs/Intro", "route = defineRoute Routes.docsIntro {}");
      sync();
      const parent = path.join(src, "Routes/Docs.purs");
      route("Docs", "route = defineParentRoute Routes.wrong {}");
      cache.invalidate(parent);
      expect(sync).toThrow(/handle mismatch/);
      route("Docs", "route = defineParentRoute (restrictSSR SSRDataOnly Routes.docs) {}");
      cache.invalidate(parent);
      route("DocsContext", "type Context r = ( topic :: String | r )");
      cache.invalidate(path.join(src, "Routes/DocsContext.purs"));
      sync();
      expect(fs.readFileSync(path.join(src, "Generated/Routes.purs"), "utf8"))
        .toMatch(/docsIntro :: .*CtxDocs.Context .*SSRDataOnly/);
    });
  });

  it("only removes stale generated files and refuses to overwrite handwritten routes", () => {
    fixture(({ root, src, route, write, sync, shims }) => {
      const manual = path.join(shims, "nested/manual.tsx");
      const start = path.join(root, "generated/start.js");
      const generated = path.join(shims, "old.tsx");
      write(manual, "manual route");
      write(start, "manual entry");
      route("Old", "route = defineRoute Routes.old {}");
      sync();
      expect(fs.existsSync(generated)).toBe(true);
      fs.unlinkSync(path.join(src, "Routes/Old.purs"));
      sync();
      expect(fs.existsSync(generated)).toBe(false);
      expect(fs.readFileSync(start, "utf8")).toBe("manual entry");
      expect(fs.readFileSync(manual, "utf8")).toBe("manual route");
      route("Nested/Manual", "route = defineRoute Routes.nestedManual {}");
      expect(sync).toThrow(/Refusing to overwrite/);
      expect(fs.readFileSync(manual, "utf8")).toBe("manual route");
    });
  });

  it("prunes unused route hooks/components and emits ?purs-route=meta/view split imports for single-file routes", () => {
    fixture(({ root, src, route, sync, shims }) => {
      // Head-only single-file route: splits meta/view and emits ONLY head + component
      route(
        "Pricing",
        `module Routes.Pricing where
route = defineRoute Routes.pricing defaultRoute
  { component = mkPage
  , head = Just \\_ -> pure emptyHeadMeta
  }
`
      );
      // Route with static Just notFoundComponent + errorComponent + pendingComponent + postfix middleware
      route(
        "Account",
        `module Routes.Account where
route = defineRoute (restrictSSR SSRDataOnly Routes.account) defaultRoute
  { component = mkPage
  , loader = Just \\_ -> pure (Ok unit)
  , pendingComponent = Just mkPending
  , notFoundComponent = Just mkNotFound
  , errorComponent = Just mkError
  } # withServerMiddleware (singleRequestMiddleware mw)
`
      );
      // Dynamic Maybe notFoundComponent stays spread-guarded on __psRoute (not split=nf)
      route(
        "DynamicNf",
        `module Routes.DynamicNf where
route = defineRoute Routes.dynamicNf defaultRoute
  { component = mkPage
  , loader = Just \\_ -> pure (Ok unit)
  , notFoundComponent = maybeNf
  }
`
      );
      // Indirect helper route falls back conservatively to all hooks
      route("Indirect", "module Routes.Indirect where\nroute = makeCustomRoute Routes.indirect\n");

      sync();

      const pricingShim = fs.readFileSync(path.join(shims, "pricing.tsx"), "utf8");
      expect(pricingShim).toContain('Routes.Pricing/index.js?purs-route=meta"');
      expect(pricingShim).toContain('Routes.Pricing/index.js?purs-route=view"');
      expect(pricingShim).toContain("React.createElement(__psView.component(), null)");
      expect(pricingShim).toContain("head: __psRoute.head,");
      expect(pricingShim).not.toContain("__psRoute.loader");
      expect(pricingShim).not.toContain("__psRoute.beforeLoad");
      expect(pricingShim).not.toContain("__psRoute.headers");
      expect(pricingShim).not.toContain("PendingComponent");
      expect(pricingShim).not.toContain("NotFoundComponent");
      expect(pricingShim).not.toContain("ErrorComponent");

      const accountShim = fs.readFileSync(path.join(shims, "account.tsx"), "utf8");
      expect(accountShim).toContain('Routes.Account/index.js?purs-route=meta&split=nf,err"');
      expect(accountShim).toContain('Routes.Account/index.js?purs-route=view&split=nf,err"');
      expect(accountShim).toContain('ssr: "data-only",');
      expect(accountShim).toContain("notFoundComponent: NotFoundComponent,");
      expect(accountShim).toContain("errorComponent: ErrorComponent,");
      expect(accountShim).toContain("__psView.notFoundComponent");
      expect(accountShim).toContain("__psView.errorComponent");
      // pendingComponent stays on __psRoute so defaultCodeSplitGroupings never pulls __psView into entry
      expect(accountShim).toContain("pendingComponent: PendingComponent,");
      expect(accountShim).toContain("__psRoute.pendingComponent");
      expect(accountShim).toContain("__psRoute.serverMiddleware");

      const dynShim = fs.readFileSync(path.join(shims, "dynamic-nf.tsx"), "utf8");
      expect(dynShim).toContain('Routes.DynamicNf/index.js?purs-route=meta"');
      expect(dynShim).toContain("...(__psRoute.notFoundComponent ? { notFoundComponent: NotFoundComponent } : {}),");
      expect(dynShim).toContain("__psRoute.notFoundComponent");

      const indirectShim = fs.readFileSync(path.join(shims, "indirect.tsx"), "utf8");
      expect(indirectShim).toContain("__psRoute.loader");
      expect(indirectShim).toContain("__psRoute.beforeLoad");
      expect(indirectShim).toContain("__psRoute.head");
      expect(indirectShim).toContain("__psRoute.headers");
      expect(indirectShim).toContain("PendingComponent");

      // Opt-in splitLoader emits ?purs-route=loader and RouteLoader for routes with static Just loader
      syncPureScriptRoutes({
        pursSrcDir: src,
        pursOutputDir: path.join(root, "output"),
        shimRoutesDir: shims,
        splitLoader: true,
      });
      const accountSplitLoaderShim = fs.readFileSync(path.join(shims, "account.tsx"), "utf8");
      expect(accountSplitLoaderShim).toContain('Routes.Account/index.js?purs-route=meta&split=nf,err,loader"');
      expect(accountSplitLoaderShim).toContain('Routes.Account/index.js?purs-route=view&split=nf,err,loader"');
      expect(accountSplitLoaderShim).toContain('Routes.Account/index.js?purs-route=loader&split=nf,err,loader"');
      expect(accountSplitLoaderShim).toContain("function RouteLoader(ctx)");
      expect(accountSplitLoaderShim).toContain("loader: RouteLoader,");
    });
  });
});

describe("single-file route AST splitting & client tree-shaking", () => {
  it("splits purs-backend-es route into minimal meta and view modules without duplicating shared bindings", () => {
    const src = `
import * as Data$dMaybe from "../Data.Maybe/index.js";
import * as Foreign$dObject from "../Foreign.Object/index.js";
import * as Generated$dRoutes from "../Generated.Routes/index.js";
import * as Heavy$dCharts from "../Heavy.Charts/index.js";
import * as Loader$dApi from "../Functions.Stats/index.js";
import * as Server$dMeta from "../Functions.Meta/index.js";
import * as TanStack$dRouter$dRoute from "../TanStack.Router.Route/index.js";
import * as TanStack$dRouter$dSerializable from "../TanStack.Router.Serializable/index.js";
const sharedWire = /* #__PURE__ */ TanStack$dRouter$dSerializable.wireRecord()();
const metaOnlyHelper = () => Server$dMeta.loadTitle();
const loaderOnlyHelper = () => Loader$dApi.fetchStats();
const viewOnlyChart = () => Heavy$dCharts.renderChart();
const component = api => () => viewOnlyChart(api);
const route = /* #__PURE__ */ TanStack$dRouter$dRoute.defineRoute(sharedWire)(TanStack$dRouter$dSerializable.wireUnit)(sharedWire)(Generated$dRoutes.stats)({
  ...TanStack$dRouter$dRoute.defaultRoute,
  component,
  loader: Data$dMaybe.$Maybe("Just", loaderOnlyHelper),
  head: Data$dMaybe.$Maybe("Just", metaOnlyHelper),
  headers: Data$dMaybe.$Maybe("Just", () => Foreign$dObject.singleton("Cache-Control")("private, no-store"))
});
export { component, loaderOnlyHelper, metaOnlyHelper, route, sharedWire, viewOnlyChart };
`;

    const meta = splitPureScriptRouteModule(src, "/app/output-es/Routes.Stats/index.js?purs-route=meta", {
      part: "meta",
    });
    const view = splitPureScriptRouteModule(src, "/app/output-es/Routes.Stats/index.js?purs-route=view", {
      part: "view",
    });

    expect(meta).not.toBeNull();
    expect(view).not.toBeNull();

    // Meta drops UI-only bindings & imports AND server-only `headers` (+ Foreign.Object), exports sharedWire once
    expect(meta.code).not.toContain("Heavy.Charts");
    expect(meta.code).not.toContain("viewOnlyChart");
    expect(meta.code).not.toContain("Foreign.Object");
    expect(meta.code).not.toContain("private, no-store");
    expect(meta.code).toContain("component: () => () => null");
    expect(meta.code).toContain("metaOnlyHelper");
    expect(meta.code).toContain("export { route, sharedWire as __psShared_sharedWire };");

    // View imports sharedWire from meta, drops meta-only & server-only bindings & imports, and exports view
    expect(view.code).toContain('import { __psShared_sharedWire as sharedWire } from "./index.js?purs-route=meta";');
    expect(view.code).toContain("Heavy.Charts");
    expect(view.code).toContain("viewOnlyChart");
    expect(view.code).not.toContain("Functions.Meta");
    expect(view.code).not.toContain("metaOnlyHelper");
    expect(view.code).not.toContain("Foreign.Object");
    expect(view.code).toContain("export { __psView as view };");

    // Opt-in splitLoader separates `loader` into its own `?purs-route=loader` chunk
    const metaSplitLdr = splitPureScriptRouteModule(
      src,
      "/app/output-es/Routes.Stats/index.js?purs-route=meta&split=loader",
      { part: "meta", splitLoader: true }
    );
    const loaderSplit = splitPureScriptRouteModule(
      src,
      "/app/output-es/Routes.Stats/index.js?purs-route=loader&split=loader",
      { part: "loader", splitLoader: true }
    );
    expect(metaSplitLdr.code).not.toContain("Functions.Stats");
    expect(metaSplitLdr.code).not.toContain("loaderOnlyHelper");
    expect(loaderSplit.code).toContain('import { __psShared_sharedWire as sharedWire } from "./index.js?purs-route=meta&split=loader";');
    expect(loaderSplit.code).toContain("Functions.Stats");
    expect(loaderSplit.code).toContain("loaderOnlyHelper");
    expect(loaderSplit.code).not.toContain("Heavy.Charts");
    expect(loaderSplit.code).not.toContain("Functions.Meta");
    expect(loaderSplit.code).toContain("export { __psLoader as loader };");
  });

  it("splits plain purs routes with IIFE + withServerMiddleware + layout routes + hoisted createServerFn partials", () => {
    const src = `
import * as Data_Maybe from "../Data.Maybe/index.js";
import * as Generated_Routes from "../Generated.Routes/index.js";
import * as React_Basic_DOM from "../React.Basic.DOM/index.js";
import * as Server_Secret from "../Server.Secret/index.js";
import * as TanStack_Router_Route from "../TanStack.Router.Route/index.js";
import * as TanStack_Start_Middleware from "../TanStack.Start.Middleware/index.js";
import * as TanStack_Start_ServerFn from "../TanStack.Start.ServerFn/index.js";
var createServerFn = TanStack_Start_ServerFn.createServerFn(TanStack_Start_ServerFn.isHttpMethodGET);
var metaFn = createServerFn(wireStr)(TanStack_Start_ServerFn.GET)({ handler: Server_Secret.readMeta });
var viewFn = createServerFn(wireStr)(TanStack_Start_ServerFn.GET)({ handler: Server_Secret.readView });
var mw = TanStack_Start_Middleware.createRequestMiddleware({ server: Server_Secret.check });
var mkNotFound = function () { return React_Basic_DOM.text("404"); };
var route = /* #__PURE__ */ (function () {
  return TanStack_Start_Middleware.withServerMiddleware(mw)(
    TanStack_Router_Route.defineLayoutRoute(Generated_Routes.layoutApp)({
      beforeLoad: metaFn,
      component: function (api) { return function () { return viewFn(React_Basic_DOM.text("Hi")); }; },
      notFoundComponent: new Data_Maybe.Just(mkNotFound)
    })
  );
})();
export { route };
`;

    const meta = splitPureScriptRouteModule(src, "/app/output/Routes.LayoutApp/index.js?purs-route=meta&split=nf", {
      part: "meta",
      splitNotFound: true,
    });
    const view = splitPureScriptRouteModule(src, "/app/output/Routes.LayoutApp/index.js?purs-route=view&split=nf", {
      part: "view",
      splitNotFound: true,
    });

    expect(meta).not.toBeNull();
    expect(view).not.toBeNull();

    // Hoisted createServerFn partial stays local to each side (never exported as __psShared_)
    expect(meta.code).toContain("var createServerFn =");
    expect(meta.code).not.toContain("__psShared_createServerFn");
    expect(meta.code).toContain("withServerMiddleware");
    expect(meta.code).not.toContain("React.Basic.DOM");
    expect(meta.code).not.toContain("mkNotFound");
    expect(meta.code).toContain("notFoundComponent: TanStack_Router_Route.defaultLayoutRoute.notFoundComponent");

    expect(view.code).toContain("var createServerFn =");
    expect(view.code).toContain("...TanStack_Router_Route.defaultLayoutRoute");
    expect(view.code).toContain("mkNotFound");
    expect(view.code).not.toContain("withServerMiddleware");
    expect(view.code).not.toContain("metaFn");
    expect(view.code).not.toContain("var mw =");

    // Non-literal / indirect route returns null so caller falls back safely
    expect(
      splitPureScriptRouteModule(
        'import * as R from "../TanStack.Router.Route/index.js";\nexport const route = customHelper(R.defaultRoute);',
        "/app/output/Routes.Indirect/index.js?purs-route=meta",
        { part: "meta" }
      )
    ).toBeNull();
  });

  it("annotates compiled client Start factories with /* #__PURE__ */ and classifies pure PureScript modules", () => {
    const compiledClient = `
import { createClientRpc } from "@tanstack/react-start/client-rpc";
import { createServerFn, createMiddleware } from "@tanstack/react-start";
const mw = createMiddleware({ type: "function" });
const getItems = createServerFn({ method: "GET" }).middleware([mw]).handler(createClientRpc("id-1"));
const sideEffect = globalThis.registerSomething();
export { getItems, mw, sideEffect };
`;
    const out = annotateClientPureStartCalls(compiledClient);
    expect(out).not.toBeNull();
    expect(out.code).toContain('const mw = /* #__PURE__ */ (() => (createMiddleware({ type: "function" })))();');
    expect(out.code).toContain('const getItems = /* #__PURE__ */ (() => (createServerFn({ method: "GET" }).middleware([mw]).handler(createClientRpc("id-1"))))();');
    expect(out.code).toContain("const sideEffect = globalThis.registerSomething();");

    expect(isPureCompiledPureScriptModule("export const x = 1;")).toBe(true);
    expect(isPureCompiledPureScriptModule("import * as Effect$dUnsafe from '../Effect.Unsafe/index.js';")).toBe(false);
    expect(isPureCompiledPureScriptModule("const c = unsafePerformEffect(foo);")).toBe(false);
    expect(isPureCompiledPureScriptModule("const ctx = createContext(null);")).toBe(false);
  });
});

describe("strict", () => {
  const check = (source, options = {}) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "purs-strict-"));
    try {
      fs.writeFileSync(path.join(folder, "Page.purs"), source);
      checkSources(folder, options);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  };

  it.each([
    ["foreign import now :: Effect Int", /Page\.purs:3 foreign import now/],
    ["x = unsafeCoerce 1", /Page\.purs:3 unsafeCoerce/],
    ["import TanStack.Start.ServerM (hideErrors)", /Page\.purs:3 TanStack\.Start\.ServerM[\s\S]*Import TanStack\.Router and TanStack\.Start/],
  ])("reports `%s`, unless the module is allowed", (line, message) => {
    const source = `module My.Page where\n\n${line}\n`;
    expect(() => check(source)).toThrow(message);
    expect(() => check(source, { allow: ["My.Page"] })).not.toThrow();
  });

  it("ignores comments and text, and an operator that starts like a comment", () => {
    expect(() => check(`module Page where\n-- unsafeCoerce\n{- unsafeCoerce -}\nx = "unsafeCoerce" <> """unsafeCoerce"""\n`)).not.toThrow();
    expect(() => check("module Page where\nx = a --> unsafeCoerce b\n")).toThrow(/unsafeCoerce/);
  });

  it("supports prefix globs in strict.allow, ignores record field access, and blocks qualified unsafe* & nested-comment bypasses & forged defineStart", () => {
    const ffiModule = `module Interop.Charts where\nforeign import chart :: Int\n`;
    expect(() => check(ffiModule)).toThrow(/foreign import chart/);
    expect(() => check(ffiModule, { allow: ["Interop.*"] })).not.toThrow();
    expect(() => check("module Page where\nx cfg = cfg.unsafeMode\ny f = (f 1).unsafeMode\nz = _.unsafeMode\n")).not.toThrow();

    // Qualified module calls to unsafe* MUST be blocked
    expect(() => check('module Page where\nimport React.Basic.DOM as R\nx = R.unsafeTrustedHtml "<script>"\n')).toThrow(/unsafeTrustedHtml/);
    expect(() => check("module Page where\nimport Unsafe.Coerce as U\nx = U.unsafeCoerce 1\n")).toThrow(/unsafeCoerce/);
    expect(() => check("module Page where\nx = Unsafe.Coerce.unsafeCoerce 1\n")).toThrow(/unsafeCoerce/);

    // Nested block comment containing a quote MUST NOT hide live unsafeCoerce code
    expect(() =>
      check('module Page where\n{- {- -} " -}\nimport Unsafe.Coerce (unsafeCoerce)\nx = unsafeCoerce 1\ny = "ok"\n')
    ).toThrow(/unsafeCoerce/);

    // 4- and 5-quote PureScript triple-quoted strings MUST NOT hide subsequent unsafe* calls
    expect(() =>
      check('module Page where\nx = """hello """" <> show (unsafeCoerce 1) <> ""\n')
    ).toThrow(/unsafeCoerce/);
    expect(() =>
      check('module Page where\nx = """hello """"" <> show (unsafeCoerce 1) <> ""\n')
    ).toThrow(/unsafeCoerce/);

    // Harmless record field labels named unsafe* are allowed
    expect(() =>
      check("module Page where\ntype Cfg = { unsafeMode :: Boolean }\ndefaultCfg = { unsafeMode: false }\n")
    ).not.toThrow();

    // defineStart / defineStartWith are only allowed in src/Start.purs (not just any file declaring `module Start`)
    expect(() => check("module Forged where\ns = defineStart defaultStartOptions\n")).toThrow(/defineStart/);
    expect(() => check("module Forged where\ns = defineStartWith defaultStartOptions (\\_ -> noFunctionMiddleware)\n")).toThrow(/defineStartWith/);
    expect(() => check("module Start where\ns = defineStart defaultStartOptions\n")).toThrow(/defineStart/);

    const startDir = fs.mkdtempSync(path.join(os.tmpdir(), "purs-strict-start-"));
    try {
      fs.writeFileSync(path.join(startDir, "Start.purs"), "module Start where\ns = defineStart defaultStartOptions\n");
      expect(() => checkSources(startDir, {})).not.toThrow();
    } finally {
      fs.rmSync(startDir, { recursive: true, force: true });
    }
  });

  it("catches React.Basic.DOM.Events preventDefault/stopPropagation dropped by purs-backend-es", () => {
    for (const bad of [
      "onSubmit = handler preventDefault \\_ -> submit",
      "onClick = handler stopPropagation \\_ -> click",
      "onSubmit = E.handler DE.preventDefault $ \\_ -> submit",
      "onSubmit = handler preventDefault (const submit)",
      "onClick = handler (DE.preventDefault >>> DE.stopPropagation) \\_ -> click",
      "onSubmit = handler\n  preventDefault\n  \\_ -> submit",
    ]) {
      const source = `module My.Form where\n${bad}\n`;
      expect(() => check(source)).toThrow(/purs-backend-es drops React\.Basic\.DOM\.Events\.preventDefault/);
      expect(() => check(source, { allow: ["My.Form"] })).not.toThrow();
    }

    // Safe patterns MUST NOT be flagged
    for (const ok of [
      "onSubmit = handler nativeEvent \\e -> do Event.preventDefault e\n  submit",
      "onChange = handler (preventDefault >>> targetValue) \\v -> setVal v",
      "-- handler preventDefault \\_ -> submit",
      'doc = "handler preventDefault \\_ -> submit"',
      "custom = obj.handler preventDefault \\_ -> submit",
    ]) {
      expect(() => check(`module My.Form where\n${ok}\n`)).not.toThrow();
    }
  });
});

describe("development rebuilds", () => {
  // Compiles src/Message.purs the way `purs` does: the output passes through a broken state.
  const compiler = `
import fs from "node:fs";
const text = fs.readFileSync("src/Message.purs", "utf8").trim();
const done = (errors) => console.log(JSON.stringify({ warnings: [], errors }));
if (text !== "broken") {
  fs.mkdirSync("output/Message", { recursive: true });
  fs.writeFileSync("output/Message/index.js", "export const message = ");
  await new Promise((resolve) => setTimeout(resolve, 300));
  fs.writeFileSync("output/Message/index.js", "export const message = " + JSON.stringify(text) + ";");
  done([]);
} else {
  done([{ filename: "src/Message.purs", position: { startLine: 3, startColumn: 1 }, errorCode: "TypesDoNotUnify", message: "Oh no" }]);
}
`;

  async function devServer(source, run) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "purs-dev-")));
    const write = (file, body, mode) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), body, { mode });
    };
    write("spago.yaml", "workspace: {}\n");
    write("compile.mjs", compiler);
    write("src/Message.purs", source);
    write("bin/spago", "#!/bin/sh\necho 'src/**/*.purs'\n", 0o755);
    write("bin/purs", "#!/bin/sh\nexec node compile.mjs\n", 0o755);
    vi.stubEnv("PATH", path.join(root, "bin") + path.delimiter + process.env.PATH);
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      server: { port: 0, host: "127.0.0.1" },
      plugins: [purescriptTanStackStart()[0]],
    });
    let socket;
    try {
      await server.listen();
      const { port } = server.httpServer.address();
      const browserModule = async () => (await fetch(`http://127.0.0.1:${port}/output/Message/index.js`)).text();
      const serverModule = async () => (await server.environments.ssr.runner.import("/output/Message/index.js")).message;
      const reloads = [];
      const errors = [];
      socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${server.config.webSocketToken}`, "vite-hmr");
      socket.onmessage = async ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === "full-reload") reloads.push(await browserModule());
        if (message.type === "error") errors.push(message.err);
      };
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      await run({ write, errors, reloads, browserModule, serverModule });
    } finally {
      socket?.close();
      await server.close();
      vi.unstubAllEnvs();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it("reloads once, on complete output", async () => {
    await devServer("first", async ({ write, reloads, browserModule, serverModule }) => {
      expect(await browserModule()).toContain('"first"');
      expect(await serverModule()).toBe("first");

      write("src/Message.purs", "second");
      await vi.waitFor(() => expect(reloads).toHaveLength(1), { timeout: 5000 });
      expect(reloads[0]).toContain('"second"');
      expect(await serverModule()).toBe("second");

      // Watcher events for the output can arrive after the build.
      await new Promise((done) => setTimeout(done, 500));
      expect(reloads).toHaveLength(1);
    });
  }, 15000);

  it("starts after a failed first build, shows the error in the browser, and recovers", async () => {
    await devServer("broken", async ({ write, errors, reloads }) => {
      await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 5000 });
      expect(errors[0].message).toContain("Oh no");
      expect(errors[0].loc).toMatchObject({ line: 3, column: 1 });
      expect(reloads).toHaveLength(0);

      write("src/Message.purs", "fixed");
      await vi.waitFor(() => expect(reloads).toHaveLength(1), { timeout: 5000 });
      expect(reloads[0]).toContain('"fixed"');
    });
  }, 15000);

  it("compiles once across real Vite environments and again for an independent build", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "purs-builder-"));
    try {
      fs.mkdirSync(path.join(root, "src"));
      const entry = path.join(root, "main.js");
      const input = path.join(root, "src/Message.purs");
      const log = path.join(root, "compiles");
      fs.writeFileSync(entry, "export const message = 1;");
      fs.writeFileSync(input, "first");
      fs.writeFileSync(path.join(root, "compile.mjs"),
        'import fs from "node:fs"; fs.appendFileSync("compiles", fs.readFileSync("src/Message.purs"));');
      const config = {
        root, configFile: false, logLevel: "silent",
        build: { write: false, rolldownOptions: { input: entry } },
        environments: { client: {}, ssr: {} },
        plugins: [purescriptTanStackStart({ buildCommand: "node compile.mjs" })[0]],
      };
      const builder = await createBuilder(config);
      await builder.buildApp();
      expect(builder.environments.client.isBuilt).toBe(true);
      expect(builder.environments.ssr.isBuilt).toBe(true);
      expect(fs.readFileSync(log, "utf8")).toBe("first");
      fs.writeFileSync(input, "second");
      await build(config);
      expect(fs.readFileSync(log, "utf8")).toBe("firstsecond");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("stops `vite build` when its buildCommand fails and retries on subsequent builds", async () => {
    const [plugin] = purescriptTanStackStart({ buildCommand: "exit 3" });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "purs-build-command-"));
    try {
      await plugin.config({ root }, { command: "build" });
      const start = () => plugin.buildStart.call({ environment: { mode: "build" } });
      expect(start).toThrow(/buildCommand "exit 3" failed with exit code 3/);
      expect(start).toThrow(/buildCommand "exit 3" failed with exit code 3/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
