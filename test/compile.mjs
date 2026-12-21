// Compile against the actual library sources. Keep deliberately invalid
// modules out of the Spago workspace and verify the compiler's diagnostics.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncPureScriptRoutes, transformPureScriptStart } from "../packages/vite-plugin-purescript-start/src/index.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "purs-start-compile-"));
const out = path.join(tmp, "output");
const src = path.join(tmp, "src");
const sources = execFileSync("spago", ["sources"], { encoding: "utf8" })
  .trim().split(/\r?\n/).filter((s) => !s.startsWith("examples/"));
function compile(name, code, expected) {
  const file = path.join(tmp, name + ".purs");
  fs.writeFileSync(file, `module ${name} where\nimport Prelude\n${code}\n`);
  const result = spawnSync("purs", ["compile", "--json-errors", "--output", out,
    ...sources, path.join(src, "Generated/Routes.purs"), file], { encoding: "utf8" });
  if (result.error) throw result.error;
  const errors = JSON.parse(result.stdout).errors;
  if (expected) {
    assert.equal(result.status, 1, name + " should fail compilation");
    assert.ok(errors.some((e) => e.filename.endsWith(name + ".purs") && expected.test(e.message)),
      name + ": " + JSON.stringify(errors));
  } else {
    assert.equal(result.status, 0, JSON.stringify(errors));
  }
  console.log("✓", name);
}

try {
  const routes = path.join(src, "Routes");
  fs.mkdirSync(path.join(routes, "LayoutPrivate"), { recursive: true });
  fs.writeFileSync(path.join(routes, "LayoutPrivate.purs"),
    "route = defineLayoutRoute (restrictLayoutSSR SSRClientOnly Routes.layoutPrivate) {}");
  fs.writeFileSync(path.join(routes, "LayoutPrivate/Home.purs"),
    "route = defineStaticRoute Routes.layoutPrivateHome {}");
  syncPureScriptRoutes({ pursSrcDir: src, pursOutputDir: out, shimRoutesDir: path.join(tmp, "routes") });

  compile("Hoisted", `
import TanStack.Start (GET(..), ServerFn, createServerFn)
a :: ServerFn GET Unit String
a = createServerFn GET { handler: pure "a" }
b :: ServerFn GET Unit String
b = createServerFn GET { handler: pure "b" }
c :: ServerFn GET Unit Int
c = createServerFn GET { handler: pure 1 }
d :: ServerFn GET Unit Int
d = createServerFn GET { handler: pure 2 }`);
  const compiled = path.join(out, "Hoisted/index.js");
  const transformed = transformPureScriptStart(fs.readFileSync(compiled, "utf8"), compiled);
  assert.equal(transformed.code.match(/createServerFn\(\{ method: "GET" \}\)/g)?.length, 4);

  compile("WidenParent", `
import Generated.Routes as Routes
import TanStack.Router (SSRFull(..), restrictSSR)
bad = restrictSSR SSRFull Routes.layoutPrivateHome`, /CanRestrictSSR/);
  compile("FakeLoader", `
import Generated.Routes as Routes
import TanStack.Router.Route (LoadedRouteApi, loadedRouteApi)
bad :: LoadedRouteApi "/home" () Unit () Boolean
bad = loadedRouteApi Routes.layoutPrivateHome`, /loadedRouteApi/);
  compile("WrongLoaderType", `
import Generated.Routes as Routes
import TanStack.Router (LoadedRouteApi, RouteOutcome(..), defaultSplitLifecycle, defineSplitRoute)
bad :: LoadedRouteApi "/home" () Unit () Boolean
bad = (defineSplitRoute Routes.layoutPrivateHome
  { loader: \\_ -> pure (Ok "text"), lifecycle: defaultSplitLifecycle }).api`, /Boolean|String/);
  compile("ClientOnServer", `
import Effect.Class (liftEffect)
import TanStack.Router.ClientM (ClientM, runClientM)
import TanStack.Start (ServerM)
bad :: forall a. ClientM a -> ServerM a
bad = liftEffect <<< runClientM`, /runClientM/);

  compile("StaticLoader", `
import Generated.Routes as Routes
import TanStack.Router (staticRouteApi, useLoaderData)
bad = useLoaderData (staticRouteApi Routes.layoutPrivateHome)`, /LoadedRouteApi/);
  compile("PrivateEnv", `
import TanStack.Start (getPublicEnv)
import Type.Proxy (Proxy(..))
import Effect (Effect)
import Data.Maybe (Maybe)
bad :: Effect (Maybe String)
bad = getPublicEnv (Proxy :: Proxy "SECRET")`, /Append/);
  compile("FormGet", `
import TanStack.Start (GET, FormData, ServerFn, createFormServerFn)
import Data.Either (Either(..))
bad :: ServerFn GET FormData String
bad = createFormServerFn { formValidator: \\_ -> Right unit, handler: \\_ -> pure "ok" }`, /POST/);
  compile("MissingValidator", `
import TanStack.Start (POST(..), ServerFn, createServerFn)
bad :: ServerFn POST String String
bad = createServerFn POST { handler: pure "ok" }`, /Unit/);
  compile("EffectInContext", `
import TanStack.Router (LayoutHandle, SSRFull, defineLayoutRoute)
import Effect (Effect)
bad :: LayoutHandle "/private" () () ( action :: Effect Unit ) SSRFull -> _
bad handle = defineLayoutRoute handle`, /Wire/);

  for (const kind of ["Function", "Request"]) {
    const prefix = kind === "Function" ? "" : kind;
    compile(kind + "Collision", `
import TanStack.Start
first :: ${kind}Middleware () (tag :: String)
first = create${kind}Middleware { server: \\{ next } -> continue (next { tag: "text" }) }
second :: ${kind}Middleware () (tag :: Int)
second = create${kind}Middleware { server: \\{ next } -> continue (next { tag: 1 }) }
bad = compose${prefix}Middleware (single${prefix}Middleware first) second`, /tag|Nub/);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
