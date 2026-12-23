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
import Data.Tuple (Tuple(..))
import TanStack.Start (GET(..), ServerFn, createPublicGetFn, createServerFn)
a :: ServerFn GET Unit String
a = createServerFn GET { handler: \\_ -> pure "a" }
b :: ServerFn GET Unit String
b = createServerFn GET { handler: \\_ -> pure "b" }
c :: ServerFn GET Unit Int
c = createServerFn GET { handler: \\_ -> pure 1 }
d :: ServerFn GET Unit Int
d = createServerFn GET { handler: \\_ -> pure 2 }
p1 :: ServerFn GET Unit String
p1 = createPublicGetFn { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ], handler: \\_ -> pure "p1" }
p2 :: ServerFn GET Unit String
p2 = createPublicGetFn { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ], handler: \\_ -> pure "p2" }`);
  const compiled = path.join(out, "Hoisted/index.js");
  const transformed = transformPureScriptStart(fs.readFileSync(compiled, "utf8"), compiled);
  assert.equal(transformed.code.match(/createServerFn\(\{ method: "GET" \}\)/g)?.length, 6);
  assert.equal(transformed.code.match(/runPublicServerMToWirePromise/g)?.length, 2);

  // Every server/client primitive, compiled by purs and by purs-backend-es, must reach the
  // forms that TanStack Start can split.
  compile("Primitives", `
import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Tuple (Tuple(..))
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
rawCsv :: RawServerFn GET Unit
rawCsv = createRawServerFn GET { handler: \\_ -> pure (textResponse StatusOK "a,b\\n1,2\\n") }
rawValidated :: RawServerFn POST { id :: Int }
rawValidated = createRawServerFn POST
  { middleware: singleMiddleware tagged
  , inputValidator: safeFromWire
  , handler: \\{ data: input, context } -> pure (textResponse StatusOK (context.tag <> show input.id))
  }
publicPlain :: ServerFn GET Unit String
publicPlain = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ]
  , handler: \\_ -> do
      _ <- getServerEnv "PUBLIC_MODE"
      _ <- getRequestSignal
      pure "ok"
  }
publicFull :: ServerFn GET { id :: Int } Int
publicFull = createPublicGetFn
  { inputValidator: safeFromWire
  , cacheHeaders: \\n ->
      [ Tuple "Cache-Control" "public, s-maxage=60"
      , Tuple "Vercel-Cache-Tag" ("item:" <> show n <> ",items")
      ]
  , notFoundCacheHeaders:
      [ Tuple "Cache-Control" "public, s-maxage=15"
      , Tuple "Vercel-Cache-Tag" "items"
      ]
  , handler: \\{ data: input } ->
      if input.id == 0 then throwServerNotFound else pure input.id
  }
serverOnly = createServerOnlyFn \\(name :: String) -> pure name
clientOnlyFn = createClientOnlyFn \\(line :: String) -> liftEffect (log line)
isomorphic :: Unit -> Aff (Maybe String)
isomorphic = createIsomorphicFn { server: \\_ -> getCookie "theme", client: \\_ -> pure Nothing }`);
  const esOut = path.join(tmp, "output-es");
  execFileSync("purs-backend-es", ["build", "--corefn-dir", out, "--output-dir", esOut], { stdio: "ignore" });
  for (const dir of [out, esOut]) {
    const hoistedFile = path.join(dir, "Hoisted/index.js");
    const hoistedTransformed = transformPureScriptStart(fs.readFileSync(hoistedFile, "utf8"), hoistedFile);
    assert.equal(hoistedTransformed.code.match(/createServerFn\(\{ method: "GET" \}\)/g)?.length, 6);
    assert.equal(hoistedTransformed.code.match(/runPublicServerMToWirePromise/g)?.length, 2);

    const file = path.join(dir, "Primitives/index.js");
    const { code } = transformPureScriptStart(fs.readFileSync(file, "utf8"), file);
    const count = (re) => code.match(re)?.length ?? 0;
    assert.equal(count(/createServerFn\(\{ method: "GET" \}\)/g), 6);
    assert.equal(count(/createServerFn\(\{ method: "POST" \}\)/g), 4);
    assert.equal(count(/runServerMToWebResponse/g), 2);
    assert.equal(count(/runPublicServerMToWirePromise/g), 2);
    assert.equal(count(/\.validator\(/g), 6);
    assert.equal(count(/\.middleware\(/g), 4);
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
  assert.match(shim, /createElement\(\$refresh\.own\("home\.tsx:component", __ps(?:Route|View)\.component\)/);
  console.log("✓ refreshed");

  compile("OwnTypes", `
import Control.Lazy as Lazy
import Data.Array.NonEmpty (NonEmptyArray)
import Data.DateTime (DateTime)
import Data.DateTime.Instant (Instant)
import Data.Either (Either(..))
import Data.JSDate (JSDate)
import Data.List (List)
import Data.Map (Map)
import Data.Set (Set)
import Data.ArrayBuffer.Types (Uint8Array)
import TanStack.Router (class PlainJson, class Wire, wireVia)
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
  wire = Lazy.defer \\_ -> wireVia (\\(Tree id children) -> { id, children }) \\r -> Right (Tree r.id r.children)
type StandardTypes =
  { ch :: Char
  , nea :: NonEmptyArray Int
  , list :: List String
  , set :: Set Int
  , map :: Map String Int
  , jsDate :: JSDate
  , instant :: Instant
  , dt :: DateTime
  , bytes :: Uint8Array
  }
checkWire :: forall a. Wire a => a -> a
checkWire x = x
checkJson :: forall a. PlainJson a => a -> a
checkJson x = x
stdWire :: StandardTypes -> StandardTypes
stdWire = checkWire
stdJson :: StandardTypes -> StandardTypes
stdJson = checkJson`);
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
bad = coerce Routes.layoutPrivateHome :: RouteHandle "/home" (id :: String) Unit () () SSRFull`, /Could not match|Coercible/);
  compile("CoercedMiddleware", `
import Safe.Coerce (coerce)
import TanStack.Start (MiddlewareChain)
bad :: MiddlewareChain () -> MiddlewareChain (user :: String)
bad = coerce`, /Could not match|Coercible/);
  compile("CoercedStartContext", `
import Safe.Coerce (coerce)
import TanStack.Start (StartContext)
bad :: StartContext () () -> StartContext (user :: String) ()
bad = coerce`, /Could not match|Coercible/);
  compile("Vertical4StartApis", `
import Data.Either (Either)
import Data.Maybe (Maybe(..))
import Effect.Aff (Aff)
import Foreign.Object (Object)
import Foreign.Object as Object
import React.Basic.Hooks (Hook)
import TanStack.Router (CompiledRouteSpec, CompiledRouterOptions, defaultRouterOptions, defineRouterOptionsPerRequest)
import TanStack.Start (ApiRequest, FunctionMiddleware, GET(..), HandlerType(..), RawServerFn, RequestMiddleware, ServerFn, ServerFnError, StartContext, UseServerFn, WebResponse, appendNextResultHeader, callServerFnWith, composeMiddleware, continue, createFunctionMiddleware, createRequestMiddleware, createServerFn, defaultStartOptions, defineStart, defineStartWith, devCookieOptions, getGlobalRequestContext, getRequestHost, getRequestIP, getRequestProtocol, getResponseHeader, getResponseStatus, globalFunctionMiddleware, liftRequestMiddleware, nextResultHeader, nextResultStatus, readApiRequestJsonAs, removeResponseHeader, serverFnUrl, setNextResultHeader, singleRequestMiddleware, useRawServerFn, useRawServerFnWith, withServerMiddleware)
reqMw :: RequestMiddleware () ( reqId :: String )
reqMw = createRequestMiddleware
  { server: \\{ pathname, handlerType, next } -> do
      let _ = pathname <> case handlerType of
            ServerFnHandler -> "fn"
            RouterHandler -> "router"
      res <- next { reqId: "r-1" }
      let _ = nextResultStatus res
      _ <- nextResultHeader "x-test" res
      setNextResultHeader "x-after" "1" res
      appendNextResultHeader "vary" "Accept" res
      continue (pure res)
  }
started :: { options :: _, context :: StartContext ( reqId :: String ) ( reqId :: String ) }
started = defineStart (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw })
fnMw :: FunctionMiddleware ( reqId :: String ) ( m :: String )
fnMw = createFunctionMiddleware { server: \\{ method, context, next } -> continue (next { m: method <> context.reqId }) }
startedWith :: { options :: _, context :: StartContext ( reqId :: String ) ( reqId :: String, m :: String ) }
startedWith = defineStartWith
  (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw })
  (\\reqOnly -> composeMiddleware (globalFunctionMiddleware reqOnly) fnMw)
fnWithGlobal :: ServerFn GET Unit String
fnWithGlobal = createServerFn GET
  { middleware: composeMiddleware (globalFunctionMiddleware started.context) fnMw
  , handler: \\{ context } -> do
      g <- getGlobalRequestContext started.context
      _ <- getRequestIP { xForwardedFor: false }
      _ <- getRequestHost { xForwardedHost: false }
      _ <- getRequestProtocol { xForwardedProto: false }
      _ <- getResponseHeader "x-test"
      _ <- getResponseStatus
      removeResponseHeader "x-unused"
      pure (context.m <> g.reqId)
  }
fnWithGlobalChained :: ServerFn GET Unit String
fnWithGlobalChained = createServerFn GET
  { middleware: globalFunctionMiddleware startedWith.context
  , handler: \\{ context } -> pure (context.reqId <> context.m)
  }
perRequestRouter :: CompiledRouterOptions
perRequestRouter = defineRouterOptionsPerRequest (pure (defaultRouterOptions { ssrNonce = Just (pure "req-nonce") }))
callWithHeaders :: Aff (Either ServerFnError String)
callWithHeaders = callServerFnWith { headers: Object.singleton "x-custom" "1" } fnWithGlobal unit
fnEndpoint :: String
fnEndpoint = serverFnUrl fnWithGlobal
lifted = liftRequestMiddleware reqMw
routeWithMw :: CompiledRouteSpec -> CompiledRouteSpec
routeWithMw = withServerMiddleware (singleRequestMiddleware reqMw)
jsonBody :: ApiRequest -> _
jsonBody = readApiRequestJsonAs :: ApiRequest -> _ (Either String { ok :: Boolean })
devCookies = devCookieOptions
rawHook :: RawServerFn GET Unit -> Hook UseServerFn (Unit -> Aff (Either ServerFnError WebResponse))
rawHook = useRawServerFn
rawHookWith :: RawServerFn GET Unit -> Hook UseServerFn ({ headers :: Object String } -> Unit -> Aff (Either ServerFnError WebResponse))
rawHookWith = useRawServerFnWith`);

  compile("DefineStartWithDropsReqCtx", `
import TanStack.Start (RequestMiddleware, continue, createRequestMiddleware, defaultStartOptions, defineStartWith, noFunctionMiddleware, singleRequestMiddleware)
reqMw :: RequestMiddleware () ( reqId :: String )
reqMw = createRequestMiddleware { server: \\{ next } -> continue (next { reqId: "r-1" }) }
bad = defineStartWith (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw }) (\\_ -> noFunctionMiddleware)`, /reqId|Union/);

  compile("DefineStartWithCollision", `
import TanStack.Start (FunctionMiddleware, RequestMiddleware, continue, createFunctionMiddleware, createRequestMiddleware, defaultStartOptions, defineStartWith, singleMiddleware, singleRequestMiddleware)
reqMw :: RequestMiddleware () ( reqId :: String )
reqMw = createRequestMiddleware { server: \\{ next } -> continue (next { reqId: "r-1" }) }
fnMw :: FunctionMiddleware () ( reqId :: Int )
fnMw = createFunctionMiddleware { server: \\{ next } -> continue (next { reqId: 42 }) }
bad = defineStartWith (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw }) (\\_ -> singleMiddleware fnMw)`, /reqId|Int|String|Union/);

  compile("FormServerFnRejectsInputValidator", `
import Data.Either (Either(..))
import TanStack.Start (FormData, POST, ServerFn, createFormServerFn)
bad :: ServerFn POST FormData String
bad = createFormServerFn { formValidator: \\_ -> Right unit, inputValidator: \\_ -> Right unit, handler: \\_ -> pure "ok" }`, /only optional field/);

  compile("PublicServerMAndHttpCookies", `
import Data.Either (Either)
import Data.Maybe (Maybe)
import Data.Tuple (Tuple(..))
import Foreign.Object (Object)
import TanStack.Start (ApiRequest, ApiResponse, GET, HttpStatus(..), PublicServerM, ServerFn, ServerM, ServerRef, WebResponse, apiRequestCookie, apiRequestCookies, clearCookie, clearCookieWithOptions, createPublicGetFn, createServerRef, defaultSecureCookieOptions, devCookieOptions, emptyResponse, getRequestSignal, getServerEnv, isSecureApiRequest, liftPublicServerM, modifyServerRef, readServerRef, requireServerEnv, throwServerNotFound, webResponseSetCookies, withCookie, withCookieOptions, writeServerRef)
ref :: ServerRef Int
ref = createServerRef 0
pubHelper :: PublicServerM (Either String String)
pubHelper = do
  _ <- getRequestSignal
  _ <- readServerRef ref
  _ <- writeServerRef 1 ref
  _ <- modifyServerRef (_ + 1) ref
  _ <- getServerEnv "A"
  requireServerEnv "B"
inServerM :: ServerM (Either String String)
inServerM = liftPublicServerM pubHelper
pubFn = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ]
  , notFoundCacheHeaders: [ Tuple "Cache-Control" "public, s-maxage=10" ]
  , handler: \\_ -> throwServerNotFound :: PublicServerM String
  }
pubDynFn :: ServerFn GET Unit { id :: String }
pubDynFn = createPublicGetFn
  { cacheHeaders: \\rec ->
      [ Tuple "Cache-Control" "public, s-maxage=60"
      , Tuple "Vercel-Cache-Tag" ("product:" <> rec.id <> ",catalogue")
      ]
  , notFoundCacheHeaders:
      [ Tuple "Cache-Control" "public, s-maxage=60"
      , Tuple "Vercel-Cache-Tag" "catalogue"
      ]
  , handler: \\_ -> pure { id: "rec-1" }
  }
cookieChecks :: ApiRequest -> { one :: Maybe String, all :: Object String, secure :: Boolean, res :: ApiResponse }
cookieChecks req =
  { one: apiRequestCookie "sid" req
  , all: apiRequestCookies req
  , secure: isSecureApiRequest { xForwardedProto: true } req
  , res: emptyResponse StatusNoContent
      # withCookie "a" "1"
      # withCookieOptions "b" "2" (devCookieOptions { path = "/api" })
      # clearCookie "a"
      # clearCookieWithOptions "b" (defaultSecureCookieOptions { path = "/api" })
  }
readSetCookies :: WebResponse -> Array String
readSetCookies = webResponseSetCookies`);

  compile("FormSnapshots", `
import Data.Maybe (Maybe)
import Effect (Effect)
import TanStack.Start (FormData, FormSnapshot, readFormField, snapshotFormData)
readTitle :: FormSnapshot -> Maybe String
readTitle = readFormField "title"
snapshotTitle :: FormData -> Effect (Maybe String)
snapshotTitle fd = readTitle <$> snapshotFormData fd`);
  compile("LiveFormRejectsPureRead", `
import Data.Maybe (Maybe)
import TanStack.Start (FormData, readFormField)
bad :: FormData -> Maybe String
bad = readFormField "title"`, /FormSnapshot/);

  compile("PublicGetRejectsCookieRead", `
import Data.Maybe (Maybe)
import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, getCookie)
bad = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \\_ -> getCookie "session" :: _ (Maybe String)
  }`, /PublicServerM|ServerM/);

  compile("PublicGetRejectsSetCookie", `
import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, setCookie)
bad = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \\_ -> setCookie "session" "x"
  }`, /PublicServerM|ServerM/);

  compile("PublicGetRejectsSetResponseHeader", `
import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, setResponseHeader)
bad = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \\_ -> setResponseHeader "x-foo" "bar"
  }`, /PublicServerM|ServerM/);

  compile("PublicGetRejectsRequestHeader", `
import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, getRequestHeader)
bad = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \\_ -> getRequestHeader "authorization"
  }`, /PublicServerM|ServerM/);

  compile("PublicGetRejectsMiddleware", `
import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, noFunctionMiddleware)
bad = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public" ]
  , middleware: noFunctionMiddleware
  , handler: \\_ -> pure "ok"
  }`, /do not accept/);

  compile("PublicGetCannotBePost", `
import Data.Tuple (Tuple(..))
import TanStack.Start (POST, ServerFn, createPublicGetFn)
bad :: ServerFn POST Unit String
bad = createPublicGetFn
  { cacheHeaders: \\_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \\_ -> pure "ok"
  }`, /GET|POST/);

  compile("PublicGetRejectsInvalidCacheHeaders", `
import TanStack.Start (createPublicGetFn)
bad = createPublicGetFn
  { cacheHeaders: "public"
  , handler: \\_ -> pure "ok"
  }`, /Could not match|Function|String/);

  compile("PublicGetRejectsMismatchedDynamicCacheHeaders", `
import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn)
bad = createPublicGetFn
  { cacheHeaders: \\(n :: Int) -> [ Tuple "X-Id" (show n) ]
  , handler: \\_ -> pure "ok"
  }`, /Int|String/);

  compile("CannotForgeMonadServer", `
import Effect.Aff (Aff)
import Effect.Aff.Class (class MonadAff)
import Effect.Class (class MonadEffect)
import TanStack.Start (class MonadServer)
newtype FakeServer a = FakeServer (Aff a)
derive newtype instance Functor FakeServer
derive newtype instance Apply FakeServer
derive newtype instance Applicative FakeServer
derive newtype instance Bind FakeServer
derive newtype instance Monad FakeServer
derive newtype instance MonadEffect FakeServer
derive newtype instance MonadAff FakeServer
instance MonadServer FakeServer where
  serverToken_ _ = unit`, /ServerToken|Unit|serverToken_|Could not match/);

  compile("ServerEnvDisallowedInPlainAff", `
import Data.Maybe (Maybe)
import Effect.Aff (Aff)
import TanStack.Start (getServerEnv)
bad :: Aff (Maybe String)
bad = getServerEnv "SECRET"`, /MonadServer/);

  compile("StartContextCollision", `
import TanStack.Start (FunctionMiddleware, RequestMiddleware, continue, createFunctionMiddleware, createRequestMiddleware, defaultStartOptions, defineStart, singleMiddleware, singleRequestMiddleware)
reqMw :: RequestMiddleware () ( tag :: String )
reqMw = createRequestMiddleware { server: \\{ next } -> continue (next { tag: "a" }) }
fnMw :: FunctionMiddleware () ( tag :: Int )
fnMw = createFunctionMiddleware { server: \\{ next } -> continue (next { tag: 1 }) }
bad = defineStart (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw, functionMiddleware = singleMiddleware fnMw })`, /tag|Nub/);

  compile("FunctionMiddlewareRejectsNextResultStatus", `
import TanStack.Start (FunctionMiddleware, continue, createFunctionMiddleware, nextResultStatus)
bad :: FunctionMiddleware () ()
bad = createFunctionMiddleware
  { server: \\{ next } -> do
      res <- next {}
      let _ = nextResultStatus res
      continue (pure res)
  }`, /RequestPhase|FunctionPhase/);

  compile("FunctionMiddlewareRejectsSetNextResultHeader", `
import TanStack.Start (FunctionMiddleware, continue, createFunctionMiddleware, setNextResultHeader)
bad :: FunctionMiddleware () ()
bad = createFunctionMiddleware
  { server: \\{ next } -> do
      res <- next {}
      setNextResultHeader "x-nope" "1" res
      continue (pure res)
  }`, /RequestPhase|FunctionPhase/);

  compile("BothSearchAndUpdateSearchRedirect", `
import Generated.Routes as Routes
import TanStack.Router (redirectWith)
bad = redirectWith Routes.layoutPrivateHome {} { search: unit, updateSearch: identity }`, /Pass either/);

  compile("PureScriptTestingAndHttpAdditions", `
import Data.Either (Either)
import Effect.Aff (Aff)
import Foreign.Object as Object
import Generated.Routes as Routes
import TanStack.Router (RedirectTarget, redirectWith)
import TanStack.Start (ApiRequest, ApiResponse, HttpStatus(..), WebResponse, apiRequestSearchParams, defaultSecureCookieOptions, emptyResponse, tryWithCookie, tryWithCookieOptions)
import TanStack.Start.Testing (defaultTestRequest, mkTestRequest, runTestApiHandler, runTestPublicServerM, runTestServerMWithRequest, withTestServerEnv)
redirUpdate :: RedirectTarget
redirUpdate = redirectWith Routes.layoutPrivateHome {} { updateSearch: identity, statusCode: 302 }
cookieSafe :: ApiResponse -> Either String ApiResponse
cookieSafe r = tryWithCookie "sid" "abc" r >>= tryWithCookieOptions "other" "1" defaultSecureCookieOptions
multiQuery :: ApiRequest -> Array String
multiQuery = apiRequestSearchParams "tag"
testAction :: Aff WebResponse
testAction = withTestServerEnv Object.empty do
  let req = mkTestRequest defaultTestRequest
  _ <- runTestPublicServerM (pure unit)
  _ <- runTestServerMWithRequest req (pure unit)
  runTestApiHandler (\\_ -> pure (emptyResponse StatusNoContent)) { params: {}, request: req, context: {} }`);

  compile("BothSearchAndUpdateSearchLink", `
import Generated.Routes as Routes
import TanStack.Router (linkWith)
bad = linkWith Routes.layoutPrivateHome {} { search: unit, updateSearch: identity } []`, /Pass either/);

  compile("BothSearchAndUpdateSearchNav", `
import Generated.Routes as Routes
import TanStack.Router (Navigate, navigateWith)
bad :: Navigate -> _
bad nav = navigateWith nav Routes.layoutPrivateHome {} { search: unit, updateSearch: identity }`, /Pass either/);

  compile("OptionalHooksParentLayoutRoot", `
import Data.Maybe (Maybe)
import React.Basic.Hooks (Hook)
import TanStack.Router (LayoutHandle, MatchRoute, RootHandle, RouteHandle, SSRFull, UseOptionalRouteContext, UseOptionalSearch, matchRouteAny, matchRouteFuzzyAny, useOptionalRouteContextFrom, useOptionalRouteContextFromLayout, useOptionalRouteContextFromRoot, useOptionalSearchFromLayout, useOptionalSearchFromRoot)
checkParentCtx :: RouteHandle "/org/$orgId" ( orgId :: String ) Unit ( theme :: String ) ( org :: String ) SSRFull -> Hook UseOptionalRouteContext (Maybe { theme :: String, org :: String })
checkParentCtx = useOptionalRouteContextFrom
checkLayoutSearch :: LayoutHandle "/_app" () { tab :: String } () () SSRFull -> Hook UseOptionalSearch (Maybe { tab :: String })
checkLayoutSearch = useOptionalSearchFromLayout
checkLayoutCtx :: LayoutHandle "/_app" () Unit ( theme :: String ) ( user :: String ) SSRFull -> Hook UseOptionalRouteContext (Maybe { theme :: String, user :: String })
checkLayoutCtx = useOptionalRouteContextFromLayout
checkRootSearch :: RootHandle { q :: String } () SSRFull -> Hook UseOptionalSearch (Maybe { q :: String })
checkRootSearch = useOptionalSearchFromRoot
checkRootCtx :: RootHandle Unit ( theme :: String ) SSRFull -> Hook UseOptionalRouteContext (Maybe { theme :: String })
checkRootCtx = useOptionalRouteContextFromRoot
checkMatchAny :: MatchRoute -> RouteHandle "/org/$orgId" ( orgId :: String ) Unit () () SSRFull -> Maybe { orgId :: String }
checkMatchAny = matchRouteAny
checkMatchFuzzyAny :: MatchRoute -> RouteHandle "/org/$orgId" ( orgId :: String ) Unit () () SSRFull -> Maybe { orgId :: String }
checkMatchFuzzyAny = matchRouteFuzzyAny`);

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
  compile("StringAsHtmlResponse", `
import TanStack.Start (ApiResponse, HttpStatus(..), htmlResponse)
bad :: String -> ApiResponse
bad s = htmlResponse StatusOK s`, /TrustedHtml/);
  compile("StringAsScript", `
import TanStack.Router (HeadScript, inlineScript)
bad :: String -> HeadScript
bad text = inlineScript text {}`, /TrustedHtml/);
  compile("StringAsStyle", `
import TanStack.Router (HeadStyle, inlineStyle)
bad :: String -> HeadStyle
bad text = inlineStyle text {}`, /TrustedHtml/);
  compile("StringAsScriptOnce", `
import React.Basic (JSX)
import TanStack.Router (scriptOnce)
bad :: String -> JSX
bad text = scriptOnce text`, /TrustedHtml/);
  compile("BadScriptAttr", `
import TanStack.Router (HeadScript, externalScript)
bad :: HeadScript
bad = externalScript "/app.js" { defer: "true" }`, /Boolean|String/);
  compile("BadMetaAttr", `
import TanStack.Router (MetaTag, meta)
bad :: MetaTag
bad = meta { charset: "utf-8" }`, /charset|Union/);
  compile("BadLinkAttr", `
import TanStack.Router (LinkTag, linkTag)
bad :: LinkTag
bad = linkTag { rel: "alternate", href: "/", hreflang: "en" }`, /hreflang|Union/);
  compile("ValidHeadTags", `
import Data.Maybe (Maybe(..))
import React.Basic (JSX)
import React.Basic.DOM (unsafeTrustedHtml)
import TanStack.Router (HeadMeta, canonicalLink, emptyHeadMeta, externalScript, iconLink, inlineScript, inlineStyle, meta, metaCharSet, metaHttpEquiv, metaName, metaProperty, preconnectLink, preloadLink, scriptOnce, stylesheetLink)
okHead :: HeadMeta
okHead = emptyHeadMeta
  { title = Just "Title"
  , meta =
      [ metaCharSet "utf-8"
      , metaName "description" "Desc"
      , metaProperty "og:image" "https://example.com/og.png"
      , metaHttpEquiv "x-ua-compatible" "IE=edge"
      , meta { name: "theme-color", content: "#000", media: "(prefers-color-scheme: dark)" }
      ]
  , links =
      [ canonicalLink "https://example.com"
      , iconLink "/favicon.ico"
      , stylesheetLink "/print.css"
      , preconnectLink "https://fonts.gstatic.com"
      , preloadLink { href: "/font.woff2", as: "font", type: "font/woff2", crossOrigin: "anonymous" }
      ]
  , styles = [ inlineStyle (unsafeTrustedHtml "body { color: #111; }") { media: "screen" } ]
  , scripts =
      [ externalScript "/a.js" { defer: true, async: false, crossOrigin: "anonymous" }
      , inlineScript (unsafeTrustedHtml "window.__x = 1;") { type: "module" }
      ]
  }
okOnce :: JSX
okOnce = scriptOnce (unsafeTrustedHtml "document.documentElement.dataset.theme = 'dark'")`);
  compile("Vertical2RouterApis", `
import Data.Maybe (Maybe(..))
import Effect.Aff (Aff)
import Foreign.Object as Object
import Generated.Routes as Routes
import React.Basic (JSX)
import TanStack.Router (BlockerState(..), RedirectTarget, RouteOutcome, RouterStatus(..), SearchCodec, activeLinkProps, activeOptions, booleanParam, clearCache, defaultedParam, errorMessage, historyBack, historyForward, historyGo, intParam, invalidateRouterWith, linkWith, matchRoute, matchRouteFuzzy, navigateWith, notFoundAt, notFoundAtRoot, optionalParam, preloadRoute, redirectExternalWith, redirectWith, recordSearchCodec, stringArrayParam, trimmedStringParam, useBlocker, useMatchRoute, useNavigate, useRouter, useRouterState, viaParam)
type FilterSearch = { q :: Maybe String, page :: Int, archived :: Boolean, tags :: Array String }
filterCodec :: SearchCodec FilterSearch
filterCodec = recordSearchCodec
  { q: optionalParam trimmedStringParam
  , page: defaultedParam 1 intParam
  , archived: defaultedParam false booleanParam
  , tags: defaultedParam [] stringArrayParam
  }
okLink :: JSX
okLink = linkWith Routes.layoutPrivateHome {}
  { className: "nav"
  , activeOptions: activeOptions { exact: true, includeSearch: false }
  , activeProps: activeLinkProps { className: "active", _aria: Object.singleton "current" "page" }
  , _aria: Object.singleton "label" "Home"
  , _data: Object.singleton "testid" "home-link"
  , disabled: false
  , viewTransition: true
  } []
okRedirect :: RedirectTarget
okRedirect = redirectWith Routes.layoutPrivateHome {} { statusCode: 301, replace: true, hash: "top" }
okExtRedirect :: RedirectTarget
okExtRedirect = redirectExternalWith "https://example.com" { statusCode: 302 }
okNotFound :: RouteOutcome Unit
okNotFound = notFoundAt Routes.layoutPrivateHome
okRootNotFound :: RouteOutcome Unit
okRootNotFound = notFoundAtRoot
okErrMsg :: _ -> String
okErrMsg = errorMessage`);
  compile("BadLinkActiveOption", `
import Generated.Routes as Routes
import TanStack.Router (activeOptions, linkWith)
bad = linkWith Routes.layoutPrivateHome {} { activeOptions: activeOptions { exact: "yes" } } []`, /Boolean|String/);
  compile("NoComponent", `
import Generated.Routes as Routes
import TanStack.Router (CompiledRouteSpec, defaultRoute, defineRoute)
bad :: CompiledRouteSpec
bad = defineRoute Routes.layoutPrivateHome defaultRoute`, /Unit/);
  compile("LayoutContext", `
import Data.Maybe (Maybe(..))
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, LayoutHandle, RouteOutcome(..), SSRFull, defaultLayoutRoute, defineLayoutRoute)
bad :: LayoutHandle "/private" () Unit () ( user :: String ) SSRFull -> CompiledRouteSpec
bad handle = defineLayoutRoute handle defaultLayoutRoute
  { component = \\_ -> reactComponent "Private" \\_ -> pure mempty }`, /user/);
  compile("RootContextMissing", `
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, RootHandle, SSRFull, defaultRootRoute, defineRootRoute)
bad :: RootHandle Unit ( theme :: String ) SSRFull -> CompiledRouteSpec
bad handle = defineRootRoute handle defaultRootRoute
  { component = \\_ -> reactComponent "Root" \\_ -> pure mempty }`, /theme/);
  compile("ParentRouteWithContext", `
import Data.Maybe (Maybe(..))
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, RouteHandle, RouteOutcome(..), SSRFull, defaultLayoutRoute, defineParentRoute, link)
ok :: RouteHandle "/org/$orgId" ( orgId :: String ) Unit () ( org :: String ) SSRFull -> CompiledRouteSpec
ok handle = defineParentRoute handle defaultLayoutRoute
  { beforeLoad = \\{ params } -> pure (Ok { org: params.orgId })
  , component = \\_ -> reactComponent "Org" \\_ -> pure (link handle { orgId: "acme" } [])
  }`);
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
bad :: LayoutHandle "/private" () Unit () ( action :: Effect Unit ) SSRFull -> _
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
