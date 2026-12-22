// Compile against the actual library sources. Keep deliberately invalid
// modules out of the Spago workspace and verify the compiler's diagnostics.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { syncPureScriptRoutes, transformPureScriptStart } from "../packages/vite-plugin-purescript-start/src/index.js";
import { refreshModule, refreshShim } from "../packages/vite-plugin-purescript-start/src/refresh.js";

// Inside `node_modules`, so that compiled modules can import the library's packages.
const tmp = fs.mkdtempSync(path.resolve("node_modules/.purs-start-compile-"));
const out = path.join(tmp, "output");
const src = path.join(tmp, "src");
const sources = execFileSync("spago", ["sources"], { encoding: "utf8" })
  .trim().split(/\r?\n/).filter((s) => !s.startsWith("examples/"));
function compile(name, code, expected) {
  const file = path.join(tmp, name + ".purs");
  fs.writeFileSync(file, `module ${name} where\nimport Prelude\n${code}\n`);
  const result = spawnSync("purs", ["compile", "--json-errors", "--codegen", "js,corefn", "--output", out,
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
    "route = defineLayoutRoute (restrictLayoutSSR SSRClientOnly Routes.layoutPrivate) defaultLayoutRoute {}");
  fs.writeFileSync(path.join(routes, "LayoutPrivate/Home.purs"),
    "route = defineRoute Routes.layoutPrivateHome defaultRoute {}");
  syncPureScriptRoutes({ pursSrcDir: src, pursOutputDir: out, shimRoutesDir: path.join(tmp, "routes") });

  compile("Hoisted", `
import TanStack.Start (GET(..), ServerFn, createServerFn)
a :: ServerFn GET Unit String
a = createServerFn GET { handler: \\_ -> pure "a" }
b :: ServerFn GET Unit String
b = createServerFn GET { handler: \\_ -> pure "b" }
c :: ServerFn GET Unit Int
c = createServerFn GET { handler: \\_ -> pure 1 }
d :: ServerFn GET Unit Int
d = createServerFn GET { handler: \\_ -> pure 2 }`);
  const compiled = path.join(out, "Hoisted/index.js");
  const transformed = transformPureScriptStart(fs.readFileSync(compiled, "utf8"), compiled);
  assert.equal(transformed.code.match(/createServerFn\(\{ method: "GET" \}\)/g)?.length, 4);

  // Every server/client primitive, compiled by purs and by purs-backend-es, must reach the
  // forms that TanStack Start can split.
  compile("Primitives", `
import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Effect.Console (log)
import TanStack.Router (safeFromWire)
import TanStack.Start
tagged :: FunctionMiddleware () (tag :: String)
tagged = createFunctionMiddleware { server: \\{ next } -> continue (next { tag: "t" }) }
logged :: RequestMiddleware () (seen :: Boolean)
logged = createRequestMiddleware { server: \\{ next } -> continue (next { seen: true }) }
plain :: ServerFn GET Unit String
plain = createServerFn GET { handler: \\_ -> pure "SERVER_ONLY" }
validated :: ServerFn POST { id :: Int } Int
validated = createServerFn POST { inputValidator: safeFromWire, handler: \\{ data: input } -> pure input.id }
withMiddleware :: ServerFn GET Unit String
withMiddleware = createServerFn GET
  { middleware: singleMiddleware tagged, handler: \\{ context } -> pure context.tag }
validatedWithMiddleware :: ServerFn GET { id :: Int } String
validatedWithMiddleware = createServerFn GET
  { middleware: singleMiddleware tagged, inputValidator: safeFromWire, handler: \\{ context } -> pure context.tag }
form :: ServerFn POST FormData String
form = createFormServerFn { formValidator: \\_ -> Right unit, handler: \\_ -> pure "form" }
formWithMiddleware :: ServerFn POST FormData String
formWithMiddleware = createFormServerFn
  { middleware: singleMiddleware tagged, formValidator: \\_ -> Right unit, handler: \\_ -> pure "form" }
serverOnly = createServerOnlyFn \\(name :: String) -> pure name
clientOnlyFn = createClientOnlyFn \\(line :: String) -> liftEffect (log line)
isomorphic :: Unit -> Aff (Maybe String)
isomorphic = createIsomorphicFn { server: \\_ -> getCookie "theme", client: \\_ -> pure Nothing }`);
  const esOut = path.join(tmp, "output-es");
  execFileSync("purs-backend-es", ["build", "--corefn-dir", out, "--output-dir", esOut], { stdio: "ignore" });
  for (const dir of [out, esOut]) {
    const file = path.join(dir, "Primitives/index.js");
    const { code } = transformPureScriptStart(fs.readFileSync(file, "utf8"), file);
    const count = (re) => code.match(re)?.length ?? 0;
    assert.equal(count(/createServerFn\(\{ method: "GET" \}\)/g), 3);
    assert.equal(count(/createServerFn\(\{ method: "POST" \}\)/g), 3);
    assert.equal(count(/\.validator\(/g), 4);
    assert.equal(count(/\.middleware\(/g), 3);
    assert.equal(count(/createMiddleware\(\{ type: "(function|request)" \}\)/g), 2);
    assert.equal(count(/createServerOnlyFn\(\(a\)/g), 1);
    assert.equal(count(/createClientOnlyFn\(\(a\)/g), 1);
    assert.equal(count(/createIsomorphicFn\(\)\.server\(/g), 1);
    console.log("✓ transformed", path.basename(dir));
  }

  // Fast Refresh finds these by the way `purs` and the route generator write them. If one
  // is missed, an edit silently resets the page or breaks pattern matches.
  compile("Refreshed", `
import React.Basic.DOM as R
import React.Basic.Hooks (Component, component, useState')
import React.Basic.Hooks as React
data Mode = Light | Dark String
mkMode :: Component Mode
mkMode = component "Mode" \\initial -> React.do
  _ <- useState' initial
  pure (R.text "mode")`);
  const refreshed = refreshModule(fs.readFileSync(path.join(out, "Refreshed/index.js"), "utf8"), "Refreshed").code;
  assert.match(refreshed, /var Light = \$refresh\.keep\("Refreshed\.Light:/);
  assert.match(refreshed, /var Dark = \$refresh\.keep\("Refreshed\.Dark:/);
  assert.match(refreshed, /const React_Basic_Hooks = \$refresh\.track\("Refreshed", \$hooks\)/);
  assert.match(refreshed, /setHooks\("Refreshed", "[^"]*component[^"]*useState[^"]*", \["React\.Basic\.Hooks"\]\)/);
  const shim = refreshShim(fs.readFileSync(path.join(tmp, "routes/_private/home.tsx"), "utf8"), "home.tsx").code;
  assert.match(shim, /createElement\(\$refresh\.own\("home\.tsx:component", __psRoute\.component\)/);
  console.log("✓ refreshed");

  compile("OwnTypes", `
import Control.Lazy as Lazy
import Data.Either (Either(..))
import TanStack.Router (class Wire, wireVia)
data Theme = Light | Dark
instance Wire Theme where
  wire = wireVia (case _ of
    Light -> "light"
    Dark -> "dark") case _ of
    "light" -> Right Light
    "dark" -> Right Dark
    _ -> Left "Unknown theme"
newtype UserId = UserId Int
derive newtype instance Wire UserId
data Tree = Tree UserId (Array Tree)
instance Wire Tree where
  wire = Lazy.defer \\_ -> wireVia (\\(Tree id children) -> { id, children }) \\r -> Right (Tree r.id r.children)`);
  const { wireTheme, wireTree, wireUserId, Tree, Dark } = await import(path.join(out, "OwnTypes/index.js"));
  const { toWire, fromWire, safeFromWire } = await import(path.join(out, "TanStack.Router.Serializable/index.js"));
  const sent = JSON.parse(JSON.stringify(toWire(wireTree)(new Tree(1, [new Tree(2, [])]))));
  assert.deepEqual(fromWire(wireTree)(sent), new Tree(1, [new Tree(2, [])]));
  assert.equal(fromWire(wireTheme)(toWire(wireTheme)(Dark.value)), Dark.value);
  assert.equal(safeFromWire(wireTheme)("blue").value0, "Unknown theme");
  assert.equal(safeFromWire(wireUserId)(7).value0, 7);
  console.log("✓ own types round-trip");

  compile("ForgedValue", `
import TanStack.Router (fromWire, toWire)
bad = fromWire <<< toWire :: Int -> String`, /fromWire/);
  compile("CoercedParams", `
import Generated.Routes as Routes
import Safe.Coerce (coerce)
import TanStack.Router (RouteHandle, SSRFull)
bad = coerce Routes.layoutPrivateHome :: RouteHandle "/home" (id :: String) Unit () SSRFull`, /Could not match|Coercible/);
  compile("CoercedMiddleware", `
import Safe.Coerce (coerce)
import TanStack.Start (MiddlewareChain)
bad :: MiddlewareChain () -> MiddlewareChain (user :: String)
bad = coerce`, /Could not match|Coercible/);

  compile("WidenParent", `
import Generated.Routes as Routes
import TanStack.Router (SSRFull(..), restrictSSR)
bad = restrictSSR SSRFull Routes.layoutPrivateHome`, /CanRestrictSSR/);
  compile("FakeLoader", `
import Generated.Routes as Routes
import TanStack.Router.Route (RouteApi, routeApi)
bad :: RouteApi "/home" () Unit () Boolean
bad = routeApi Routes.layoutPrivateHome`, /routeApi/);
  compile("WrongLoaderType", `
import Generated.Routes as Routes
import Data.Maybe (Maybe(..))
import TanStack.Router (RouteApi, RouteOutcome(..), defaultSplitRoute, defineSplitRoute)
bad :: RouteApi "/home" () Unit () Boolean
bad = (defineSplitRoute Routes.layoutPrivateHome defaultSplitRoute
  { loader = Just \\_ -> pure (Ok "text") }).api`, /Boolean|String/);
  compile("ClientOnServer", `
import Effect.Class (liftEffect)
import TanStack.Router.ClientM (ClientM, runClientM)
import TanStack.Start (ServerM)
bad :: forall a. ClientM a -> ServerM a
bad = liftEffect <<< runClientM`, /runClientM/);

  compile("StringAsHtml", `
import React.Basic (JSX)
import React.Basic.DOM as R
bad :: String -> JSX
bad text = R.div { dangerouslySetInnerHTML: { __html: text } }`, /TrustedHtml/);
  compile("StringAsScript", `
import Foreign.Object as Object
import TanStack.Router (HeadScript, inlineScript)
bad :: String -> HeadScript
bad text = inlineScript text Object.empty`, /TrustedHtml/);
  compile("NoComponent", `
import Generated.Routes as Routes
import TanStack.Router (CompiledRouteSpec, defaultRoute, defineRoute)
bad :: CompiledRouteSpec
bad = defineRoute Routes.layoutPrivateHome defaultRoute`, /Unit/);
  compile("LayoutContext", `
import Data.Maybe (Maybe(..))
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, LayoutHandle, RouteOutcome(..), SSRFull, defaultLayoutRoute, defineLayoutRoute)
bad :: LayoutHandle "/private" () () ( user :: String ) SSRFull -> CompiledRouteSpec
bad handle = defineLayoutRoute handle defaultLayoutRoute
  { component = \\_ -> reactComponent "Private" \\_ -> pure mempty }`, /user/);
  compile("UnknownOption", `
import Data.Either (Either(..))
import TanStack.Start (GET(..), createServerFn)
bad = createServerFn GET { validator: \\_ -> Right 1, handler: \\_ -> pure "ok" }`, /inputValidator/);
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
bad = createServerFn POST { handler: \\_ -> pure "ok" }`, /Unit/);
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
