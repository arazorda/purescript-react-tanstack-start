module Test.Http (requests, environment, cookies, dispatch, streams) where

import Prelude

import Control.Promise (Promise)
import Data.Array as Array
import Data.Either (isLeft, isRight)
import Data.Foldable (for_)
import Data.JSDate as Date
import Data.Maybe (Maybe(..), fromMaybe, isNothing)
import Data.Number (nan)
import Data.String (Pattern(..), contains, toLower)
import Data.Tuple (Tuple(..), fst)
import Effect (Effect)
import Effect.Aff (Aff, Milliseconds(..), delay, finally, never, throwError)
import Effect.Class (liftEffect)
import Effect.Exception (error)
import Effect.Ref as Ref
import Foreign.Object as Object
import Generated.Routes as Routes
import TanStack.Router.Promise (toAffE)
import TanStack.Router.Serializable as Stream
import TanStack.Start.Http as H
import TanStack.Start.Middleware as M
import TanStack.Start.Server as S
import TanStack.Start.ServerM (ServerM)
import TanStack.Start.Testing as T
import Test.Assert (check, equal, rejects)

foreign import middleware :: M.RequestMiddleware ( seeded :: String ) ( fromMw :: String )
foreign import immutableNext :: Effect M.RequestNextResult
foreign import cancel :: Stream.ByteStream -> Effect (Promise Unit)

requests :: Aff Unit
requests = do
  let request = T.mkTestRequest T.defaultTestRequest
        { headers = Object.fromHomogeneous { cookie: "session=tok123", "x-custom": "hello" } }
      ctx = { params: {}, request, context: {} }
  T.runTestServerMWithRequest request (S.getCookie "session") >>= equal "session" (Just "tok123")
  res <- T.runTestApiHandler
    (\c -> do
      S.setResponseHeader "x-helper-hdr" "applied"
      S.setCookie "sid" "tok-abc"
      S.setResponseStatus H.StatusAccepted
      pure $ H.textResponse H.StatusOK (fromMaybe "" (H.apiRequestHeader "x-custom" c.request))
    ) ctx
  equal "helper status" 202 (H.webResponseStatus res)
  equal "helper header" (Just "applied") (H.webResponseHeader "x-helper-hdr" res)
  check "helper cookie" (contains (Pattern "sid=tok-abc") (fromMaybe "" (H.webResponseHeader "set-cookie" res)))
  H.readWebResponseText res >>= equal "request header" "hello"
  rejects "test-boom" $ T.runTestServerMWithRequest request (throwError (error "test-boom"))
  rejects "handler-boom" $ T.runTestApiHandler (\_ -> throwError (error "handler-boom")) ctx

environment :: Aff Unit
environment = do
  let key = "PS_TEST_SCOPED_ENV_DEMO"
      keep = "PS_TEST_KEEP_ENV"
      readEnv = T.runTestPublicServerM (Tuple <$> S.getServerEnv key <*> S.getServerEnv keep)
  before <- readEnv
  T.withTestServerEnv (Object.singleton keep (Just "original")) do
    let overrides = Object.fromFoldable [ Tuple key (Just "scoped-val"), Tuple keep Nothing ]
    T.withTestServerEnv overrides readEnv >>= equal "scoped env" (Tuple (Just "scoped-val") Nothing)
    readEnv >>= equal "restored env" (Tuple (fst before) (Just "original"))
    rejects "env-boom" $ T.withTestServerEnv (Object.singleton keep (Just "transient")) $
      throwError (error "env-boom")
    readEnv >>= equal "restored after exception" (Tuple (fst before) (Just "original"))
  readEnv >>= equal "original env" before

cookies :: Aff Unit
cookies = do
  let request = T.mkTestRequest T.defaultTestRequest
        { url = "http://example.com/api/cart?tag=a&tag=b"
        , headers = Object.fromHomogeneous
            { cookie: "a=hello%20world; b=\"quoted=val\"; bad=%E0%A4%A; a=second; __proto__=safe; encoded=%22encoded%22"
            , "x-forwarded-proto": "https, http"
            }
        }
      scoped :: forall a. ServerM a -> Aff a
      scoped action = T.runTestServerMWithRequest request action
      empty = H.emptyResponse H.StatusNoContent
      part = H.devCookieOptions { partitioned = true }
  equal "repeated query keys" [ "a", "b" ] (H.apiRequestSearchParams "tag" request)
  check "invalid cookie name" (isLeft (H.tryWithCookie "bad(name)/@" "v" empty))
  check "insecure __Host-" (isLeft (H.tryWithCookieOptions "__Host-sid" "v" H.devCookieOptions empty))
  check "valid cookie name" (isRight (H.tryWithCookie "good_sid" "v" empty))
  check "same cookie parser" =<< ((_ == H.apiRequestCookies request) <$> scoped S.getCookies)
  for_
    [ Tuple "a" "hello world", Tuple "b" "quoted=val", Tuple "bad" "%E0%A4%A"
    , Tuple "__proto__" "safe", Tuple "encoded" "\"encoded\""
    ] \(Tuple key value) -> do
      equal key (Just value) (H.apiRequestCookie key request)
      equal key (Just value) (Object.lookup key (H.apiRequestCookies request))
      scoped (S.getCookie key) >>= equal key (Just value)
  equal "missing cookie" Nothing (H.apiRequestCookie "missing" request)
  check "ignore proxy" (not (H.isSecureApiRequest { xForwardedProto: false } request))
  check "trusted proxy" (H.isSecureApiRequest { xForwardedProto: true } request)
  check "HTTPS" $ H.isSecureApiRequest { xForwardedProto: false }
    (T.mkTestRequest T.defaultTestRequest { url = "https://example.com/" })
  res <- liftEffect $ H.toWebResponse $ H.clearCookieWithOptions "session" H.devCookieOptions { path = "/shop" }
    $ H.withCookieOptions "part" "p" part $ H.withCookie "browser_id" "bid-1" empty
  case H.webResponseSetCookies res of
    [ browser, partitioned, cleared ] -> do
      equal "secure defaults" "browser_id=bid-1; Path=/; HttpOnly; Secure; SameSite=Lax" browser
      for_ [ "part=p", "Partitioned", "Secure" ] \token -> check token (contains (Pattern token) partitioned)
      equal "clear scoped cookie" "session=; Max-Age=0; Path=/shop; HttpOnly; SameSite=Lax" cleared
    _ -> check "expected three separate Set-Cookie headers" false
  response <- T.runTestApiHandler (\_ -> S.setCookieWithOptions "part" "v" part $> empty)
    { params: {}, request, context: {} }
  let header = fromMaybe "" (H.webResponseHeader "set-cookie" response)
  for_ [ "Partitioned", "Secure" ] \token -> check token (contains (Pattern token) header)
  let defaults = H.defaultSecureCookieOptions
  for_ [ defaults { path = "/bad;path" }, defaults { domain = Just "bad domain" }, defaults { expires = Just (Date.fromTime nan) } ]
    \options -> do
      check "invalid options" (isLeft (H.tryWithCookieOptions "sid" "v" options empty))
      rejects "Invalid" $ scoped (S.setCookieWithOptions "sid" "v" options)
  rejects "Invalid cookie name" $ scoped (S.setCookie "bad(name)/@" "v")
  rejects "Invalid cookie name" $ scoped (S.deleteCookie "bad(name)/@")

dispatch :: Aff Unit
dispatch = do
  let spec = S.defineApiRoute Routes.postsPostId S.defaultApiRoute
        { middleware = M.composeRequestMiddleware (M.unsafeSeedRequestMiddlewareChain :: M.RequestMiddlewareChain ( seeded :: String )) middleware
        , get = Just \{ params, context } -> do
            S.setResponseHeader "x-from-serverm" "yes"
            pure $ H.withCookie "c2" "v2" $ H.withCookie "c1" "v1" $
              H.textResponse H.StatusOK (params.postId <> ":" <> context.fromMw <> ":" <> context.seeded)
        }
      run method headers = T.runTestApiRouteWithContext spec
        { params: Object.singleton "postId" "42"
        , request: T.mkTestRequest T.defaultTestRequest { method = method, headers = headers }
        , context: { seeded: "init" }
        }
  get <- run "GET" Object.empty
  equal "GET" 200 (H.webResponseStatus get)
  equal "response header" (Just "yes") (H.webResponseHeader "x-from-serverm" get)
  equal "cookie count" 2 (Array.length (H.webResponseSetCookies get))
  H.readWebResponseText get >>= equal "route context" "42:mw-ok:init"
  head <- run "HEAD" Object.empty
  equal "HEAD fallback" 200 (H.webResponseStatus head)
  H.readWebResponseText head >>= equal "HEAD body" ""
  missing <- run "DELETE" Object.empty
  equal "method" 405 (H.webResponseStatus missing)
  equal "Allow" (Just "GET, HEAD") (H.webResponseHeader "allow" missing)
  for_ [ "GET", "DELETE" ] \method -> do
    blocked <- run method (Object.singleton "x-block" "1")
    equal "middleware first" 403 (H.webResponseStatus blocked)
    H.readWebResponseText blocked >>= equal "blocked response" "blocked"
  redir <- run "GET" (Object.singleton "x-redir" "1")
  equal "redirect" 307 (H.webResponseStatus redir)
  equal "redirect target" (Just "/login") (H.webResponseHeader "location" redir)
  nf <- run "GET" (Object.singleton "x-nf" "1")
  equal "not found" 404 (H.webResponseStatus nf)
  let explicit = S.defineApiRoute Routes.robots S.defaultApiRoute
        { get = Just \_ -> pure (H.emptyResponse H.StatusOK)
        , head = Just \_ -> pure (H.emptyResponse H.StatusAccepted)
        }
  override <- T.runTestApiRoute explicit
    { params: Object.empty, request: T.mkTestRequest T.defaultTestRequest { method = "HEAD" } }
  equal "explicit HEAD" 202 (H.webResponseStatus override)
  next <- liftEffect immutableNext
  T.runTestServerM do
    M.setNextResultHeader "x-mutated" "ok" next
    M.appendNextResultHeader "x-multi" "a" next
  T.runTestServerM (M.nextResultHeader "x-mutated" next) >>= equal "cloned headers" (Just "ok")
  T.runTestServerM (M.nextResultHeader "x-multi" next) >>= equal "appended header" (Just "a")

streams :: Aff Unit
streams = do
  check "informational status" (isNothing (H.customStatus 100) && isNothing (H.customStatus 199))
  case H.customStatus 205 of
    Nothing -> check "205 is valid" false
    Just status -> do
      res <- liftEffect $ H.toWebResponse (H.textResponse status "ignored")
      equal "reset content" 205 (H.webResponseStatus res)
      H.readWebResponseText res >>= equal "empty 205" ""
  raw <- liftEffect $ Stream.createByteStream \ctrl -> liftEffect do
    ctrl.enqueueText "hello-raw"
    ctrl.close
  Stream.readByteStreamText (H.unwrapRawStream (H.rawTextStream raw)) >>= equal "raw stream" "hello-raw"
  events <- liftEffect $ Stream.createSseStream \ctrl -> liftEffect do
    ctrl.send { event: Just "bad\nevent: injected", id: Just "1\r\n\x00id: 2", data: "a\rb\nc" }
    ctrl.close
  check "no HTTP/2 connection header" $ not $ Array.any (\(Tuple k _) -> toLower k == "connection") (H.sseResponse events).headers
  Stream.readByteStreamText events >>= equal "SSE fields" "event: badevent: injected\nid: 1id: 2\ndata: a\ndata: b\ndata: c\n\n"
  cleaned <- liftEffect $ Ref.new false
  stream <- liftEffect $ Stream.createByteStream \_ -> finally (liftEffect $ Ref.write true cleaned) never
  toAffE (cancel stream)
  let wait n = do
        done <- liftEffect $ Ref.read cleaned
        unless done do
          check "producer cleanup on cancel" (n > 0)
          delay (Milliseconds 10.0)
          wait (n - 1)
  wait 200
