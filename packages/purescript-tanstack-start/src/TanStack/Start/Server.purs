-- | The current request and response, cookies, server environment variables, `ServerRef` and
-- | API routes. The Vite plugin keeps this module out of the browser's code.
module TanStack.Start.Server
  ( module Http
  , getRequestHeader
  , getRequestHeaders
  , getRequestUrl
  , getRequestMethod
  , getRequestSignal
  , getRequestIP
  , getRequestHost
  , getRequestProtocol
  , getResponseHeader
  , getResponseHeaders
  , getResponseStatus
  , setResponseHeader
  , appendResponseHeader
  , removeResponseHeader
  , clearResponseHeaders
  , setResponseStatus
  , getCookie
  , getCookies
  , setCookie
  , setCookieWithOptions
  , deleteCookie
  , deleteCookieWithOptions
  , getServerEnv
  , requireServerEnv
  , getGlobalStartContextRaw
  , ServerRef
  , createServerRef
  , readServerRef
  , writeServerRef
  , modifyServerRef
  , readApiRequestText
  , readApiRequestBytes
  , readApiRequestJson
  , readApiRequestJsonAs
  , readApiRequestFormData
  , ApiContext
  , ApiHandler
  , ApiRouteConfig
  , defaultApiRoute
  , CompiledApiRouteSpec
  , defineApiRoute
  , runPublicServerMToWirePromise
  ) where

import Prelude

import Control.Alt ((<|>))
import Control.Monad.Error.Class (catchError, throwError)
import Control.Promise (Promise)
import Data.Array as Array
import Data.ArrayBuffer.Types (Uint8Array)
import Data.Either (Either(..), either)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe)
import Data.String as String
import Data.Tuple (Tuple(..), fst)
import Effect (Effect)
import Effect.Aff (attempt)
import Effect.Class (liftEffect)
import Effect.Exception as Exception
import Effect.Ref (Ref)
import Effect.Ref as Ref
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Effect.Unsafe (unsafePerformEffect)
import Foreign (Foreign)
import Foreign.Object (Object)
import TanStack.Router.Promise (fromAff, toAffE)
import TanStack.Router.Route (AbortSignal, RouteHandle)
import TanStack.Router.Serializable (class Wire, WireValue, safeFromWire, toWire)
import TanStack.Start.Cookie (serializeCookie)
import TanStack.Start.Http (ApiRequest, ApiResponse, ApiResponseBody(..), CookieOptions, CustomStatusCode, HttpStatus(..), RawStream, SameSitePolicy(..), WebResponse, apiRequestBodyStream, apiRequestCookie, apiRequestCookies, apiRequestHeader, apiRequestHeaders, apiRequestMethod, apiRequestSearchParam, apiRequestSignal, apiRequestUrl, appendApiResponseHeader, bytesResponse, clearCookie, clearCookieWithOptions, customStatus, customStatusCode, defaultSecureCookieOptions, devCookieOptions, emptyResponse, htmlResponse, isSecureApiRequest, jsonRawResponse, tryJsonRawResponse, jsonResponse, rawStream, rawTextStream, readWebResponseBytes, readWebResponseText, redirectResponse, sseResponse, statusCode, streamResponse, textResponse, toWebResponse, unwrapRawStream, webResponseBodyStream, webResponseHeader, webResponseHeaders, webResponseOk, webResponseSetCookies, webResponseStatus, withCookie, withCookieOptions, withResponseHeader) as Http
import TanStack.Start.Http (ApiRequest, ApiResponse, CookieOptions, HttpStatus, WebResponse, defaultSecureCookieOptions, statusCode, toWebResponse)
import TanStack.Start.Middleware (RequestMiddlewareChain, noRequestMiddleware, toRawRequestMiddlewareArray)
import TanStack.Start.ServerM (class MonadServer, PublicServerM, ServerM, hideErrors, unsafeMkServerM, unsafeRunPublicServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)
import Web.XHR.FormData (FormData)

getRequestHeader :: String -> ServerM (Maybe String)
getRequestHeader name = liftEffect (toMaybe <$> runEffectFn1 getRequestHeader_ name)

getRequestHeaders :: ServerM (Object String)
getRequestHeaders = liftEffect (Http.apiRequestHeaders <$> getRequest_)

getRequestUrl :: ServerM String
getRequestUrl = liftEffect getRequestUrl_

getRequestMethod :: ServerM String
getRequestMethod = liftEffect (Http.apiRequestMethod <$> getRequest_)

-- | Read the current HTTP request's `AbortSignal` for cancelling long-running DB/HTTP work.
getRequestSignal :: forall m. MonadServer m => m AbortSignal
getRequestSignal = liftEffect (Http.apiRequestSignal <$> getRequest_)

-- | Read the client IP address. Pass `{ xForwardedFor: true }` only behind a trusted proxy/CDN.
getRequestIP :: { xForwardedFor :: Boolean } -> ServerM (Maybe String)
getRequestIP opts = liftEffect (toMaybe <$> runEffectFn1 getRequestIP_ opts)

-- | Read the request hostname (`x-forwarded-host` when `{ xForwardedHost: true }`).
getRequestHost :: { xForwardedHost :: Boolean } -> ServerM String
getRequestHost opts = liftEffect (runEffectFn1 getRequestHost_ opts)

-- | Read the request protocol (`"http"` or `"https"`, honoring `x-forwarded-proto` when `{ xForwardedProto: true }`).
getRequestProtocol :: { xForwardedProto :: Boolean } -> ServerM String
getRequestProtocol opts = liftEffect (runEffectFn1 getRequestProtocol_ opts)

getResponseHeader :: String -> ServerM (Maybe String)
getResponseHeader name = liftEffect (toMaybe <$> runEffectFn1 getResponseHeader_ name)

getResponseHeaders :: ServerM (Object String)
getResponseHeaders = liftEffect getResponseHeaders_

getResponseStatus :: ServerM Int
getResponseStatus = liftEffect getResponseStatus_

setResponseHeader :: String -> String -> ServerM Unit
setResponseHeader name value = liftEffect (runEffectFn2 setResponseHeader_ name value)

appendResponseHeader :: String -> String -> ServerM Unit
appendResponseHeader name value = liftEffect (runEffectFn2 appendResponseHeader_ name value)

removeResponseHeader :: String -> ServerM Unit
removeResponseHeader name = liftEffect (runEffectFn1 removeResponseHeader_ name)

clearResponseHeaders :: ServerM Unit
clearResponseHeaders = liftEffect clearResponseHeaders_

setResponseStatus :: HttpStatus -> ServerM Unit
setResponseStatus status = liftEffect (runEffectFn1 setResponseStatus_ (statusCode status))

getCookie :: String -> ServerM (Maybe String)
getCookie name = liftEffect (Http.apiRequestCookie name <$> getRequest_)

getCookies :: ServerM (Object String)
getCookies = liftEffect (Http.apiRequestCookies <$> getRequest_)

-- | Set a cookie using `defaultSecureCookieOptions` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`).
setCookie :: String -> String -> ServerM Unit
setCookie name value = setCookieWithOptions name value defaultSecureCookieOptions

-- | Set a cookie with explicit security options.
setCookieWithOptions :: String -> String -> CookieOptions -> ServerM Unit
setCookieWithOptions name value opts =
  case serializeCookie name value opts of
    Left err -> liftEffect (Exception.throw err)
    Right header -> appendResponseHeader "set-cookie" header

-- | Delete a cookie with `defaultSecureCookieOptions`.
deleteCookie :: String -> ServerM Unit
deleteCookie name = deleteCookieWithOptions name defaultSecureCookieOptions

deleteCookieWithOptions :: String -> CookieOptions -> ServerM Unit
deleteCookieWithOptions name opts =
  setCookieWithOptions name "" (opts { maxAge = Just 0, expires = Nothing })

-- | Read a server-only environment variable (`process.env[name]`).
-- | Strictly isolated to server monads (`ServerM` / `PublicServerM`) and blocked from client bundles.
getServerEnv :: forall m. MonadServer m => String -> m (Maybe String)
getServerEnv name = liftEffect (toMaybe <$> runEffectFn1 getServerEnv_ name)

-- | Read a required server-only environment variable without ever leaking `process.env` in errors.
requireServerEnv :: forall m. MonadServer m => String -> m (Either String String)
requireServerEnv name = do
  mVal <- getServerEnv name
  pure case mVal of
    Just v | v /= "" -> Right v
    _ -> Left ("Missing required server environment variable: " <> name)

-- | Read TanStack Start's global request-scoped start context (set by `Start.purs` requestMiddleware).
getGlobalStartContextRaw :: ServerM (Maybe Foreign)
getGlobalStartContextRaw = liftEffect (toMaybe <$> getGlobalStartContextRaw_)

-- | A process-global server-scoped mutable reference.
-- |
-- | **SSR safety warning:** `ServerRef` is shared across ALL concurrent requests in the
-- | server process (suitable for caches, pools, or demo stores). NEVER store per-request
-- | user/session/tenant state in a `ServerRef` — use request middleware context or cookies!
newtype ServerRef a = ServerRef (Ref a)

createServerRef :: forall a. a -> ServerRef a
createServerRef initial = ServerRef (unsafePerformEffect (Ref.new initial))

readServerRef :: forall m a. MonadServer m => ServerRef a -> m a
readServerRef (ServerRef ref) = liftEffect (Ref.read ref)

writeServerRef :: forall m a. MonadServer m => a -> ServerRef a -> m Unit
writeServerRef val (ServerRef ref) = liftEffect (Ref.write val ref)

modifyServerRef :: forall m a. MonadServer m => (a -> a) -> ServerRef a -> m a
modifyServerRef f (ServerRef ref) = liftEffect (Ref.modify f ref)

-- | Read the raw request body text (e.g. for webhook HMAC signature verification).
readApiRequestText :: ApiRequest -> ServerM String
readApiRequestText req = unsafeMkServerM (toAffE (runEffectFn1 readApiRequestText_ req))

-- | Read the raw request body as a `Uint8Array` (e.g. binary uploads or HMAC over raw bytes).
readApiRequestBytes :: ApiRequest -> ServerM Uint8Array
readApiRequestBytes req = unsafeMkServerM (toAffE (runEffectFn1 readApiRequestBytes_ req))

-- | Safely parse the request body as JSON (`Left` on invalid JSON instead of throwing).
readApiRequestJson :: ApiRequest -> ServerM (Either String Foreign)
readApiRequestJson req = readBody (runEffectFn1 readApiRequestJson_ req)

-- | Safely parse and validate the request JSON body into a PureScript type using `safeFromWire`.
readApiRequestJsonAs :: forall a. Wire a => ApiRequest -> ServerM (Either String a)
readApiRequestJsonAs req = map (_ >>= safeFromWire) (readApiRequestJson req)

-- | Safely parse the request body as `FormData` (`Left` on invalid multipart/form body).
readApiRequestFormData :: ApiRequest -> ServerM (Either String FormData)
readApiRequestFormData req = readBody (runEffectFn1 readApiRequestFormData_ req)

readBody :: forall a. Effect (Promise a) -> ServerM (Either String a)
readBody read = unsafeMkServerM (either (Left <<< Exception.message) Right <$> attempt (toAffE read))

type ApiContext (params :: Row Type) (ctx :: Row Type) =
  { params :: Record params
  , request :: ApiRequest
  , context :: Record ctx
  }

type ApiHandler params ctx = ApiContext params ctx -> ServerM ApiResponse

type ApiRouteConfig (params :: Row Type) (ctx :: Row Type) =
  { middleware :: RequestMiddlewareChain ctx
  , get :: Maybe (ApiHandler params ctx)
  , post :: Maybe (ApiHandler params ctx)
  , put :: Maybe (ApiHandler params ctx)
  , patch :: Maybe (ApiHandler params ctx)
  , delete :: Maybe (ApiHandler params ctx)
  , head :: Maybe (ApiHandler params ctx)
  , options :: Maybe (ApiHandler params ctx)
  }

-- | The defaults for `defineApiRoute`: no middleware and no methods.
defaultApiRoute
  :: forall get post put patch delete head options
   . { middleware :: RequestMiddlewareChain ()
     , get :: Maybe get
     , post :: Maybe post
     , put :: Maybe put
     , patch :: Maybe patch
     , delete :: Maybe delete
     , head :: Maybe head
     , options :: Maybe options
     }
defaultApiRoute =
  { middleware: noRequestMiddleware
  , get: Nothing
  , post: Nothing
  , put: Nothing
  , patch: Nothing
  , delete: Nothing
  , head: Nothing
  , options: Nothing
  }

foreign import data CompiledApiRouteSpec :: Type

-- | Define an API route: `apiRoute` in a module under `Routes`.
-- |
-- | Unlike server functions, API routes have no protection against cross-site requests.
defineApiRoute
  :: forall path params search routeCtx ownCtx ctx ssr
   . RouteHandle path params search routeCtx ownCtx ssr
  -> ApiRouteConfig params ctx
  -> CompiledApiRouteSpec
defineApiRoute _ cfg =
  unsafeCoerce { middleware: toRawRequestMiddlewareArray cfg.middleware, dispatch }
  where
  -- Register one TanStack ANY handler so missing methods never fall through to SSR.
  -- A GET route also accepts HEAD unless an explicit handler overrides it.
  handlers = Array.mapMaybe (\(Tuple name fn) -> map (Tuple name) fn)
    [ Tuple "GET" cfg.get
    , Tuple "HEAD" (cfg.head <|> cfg.get)
    , Tuple "POST" cfg.post
    , Tuple "PUT" cfg.put
    , Tuple "PATCH" cfg.patch
    , Tuple "DELETE" cfg.delete
    , Tuple "OPTIONS" cfg.options
    ]

  allow = String.joinWith ", " (map fst handlers)

  dispatch :: ApiContext params ctx -> Effect (Promise WebResponse)
  dispatch ctx = fromAff do
    let method = String.toUpper (Http.apiRequestMethod ctx.request)
    response <- case Array.find (\entry -> fst entry == method) handlers of
      Just (Tuple _ fn) -> unsafeRunServerM (fn ctx)
      Nothing -> pure $ Http.withResponseHeader "Allow" allow $ Http.emptyResponse Http.StatusMethodNotAllowed
    liftEffect $ toWebResponse response

-- | Internal bridge helper used by transformed `createPublicGetFn` calls.
-- | Rejects `Set-Cookie` headers, executes the `PublicServerM` handler, computes
-- | `cacheHeaders` from the handler result, and attaches them only after success
-- | (or `notFoundCacheHeaders` on `NotFound`).
runPublicServerMToWirePromise
  :: forall a
   . Wire a
  => (a -> Array (Tuple String String))
  -> Array (Tuple String String)
  -> PublicServerM a
  -> Effect (Promise WireValue)
runPublicServerMToWirePromise cacheHeaders notFoundCacheHeaders action =
  hideErrors <$> fromAff do
    rpc <- liftEffect isServerFnRpcRequest_
    let
      run = do
        notFoundHeaders <- liftEffect (validateCacheHeaders notFoundCacheHeaders)
        result <- attempt (unsafeRunPublicServerM action)
        case result of
          Right value -> do
            headers <- liftEffect (validateCacheHeaders (cacheHeaders value))
            let encoded = toWire value
            when rpc (liftEffect (applyCacheHeaders headers))
            pure encoded
          Left err -> do
            when (rpc && isNotFound_ err) $ liftEffect do
              applyCacheHeaders notFoundHeaders
              runEffectFn1 setResponseStatus_ 404
            throwError err
    catchError run \err -> do
      when (rpc && isError_ err) (liftEffect (runEffectFn1 setResponseStatus_ 500))
      throwError err

type CacheHeader = { name :: String, value :: String }

-- Validate the entire batch before the first mutation. A late invalid header
-- must never leave a public cache directive on an error response.
validateCacheHeaders :: Array (Tuple String String) -> Effect (Array CacheHeader)
validateCacheHeaders entries = do
  let headers = entries <#> \(Tuple name value) -> { name, value }
  when (Array.any (\h -> String.toLower (String.trim h.name) == "set-cookie") headers)
    (Exception.throw "Public GET server functions cannot set Set-Cookie headers.")
  runEffectFn1 validateHeaders_ headers
  pure headers

applyCacheHeaders :: Array CacheHeader -> Effect Unit
applyCacheHeaders headers = unless (Array.null headers) do
  cookies <- toMaybe <$> runEffectFn1 getResponseHeader_ "set-cookie"
  when (cookies /= Nothing) $
    Exception.throw "Public GET server functions cannot attach cache headers when a Set-Cookie response header is present."
  runEffectFn1 writeHeaders_ headers

foreign import validateHeaders_ :: EffectFn1 (Array CacheHeader) Unit
foreign import writeHeaders_ :: EffectFn1 (Array CacheHeader) Unit
foreign import isServerFnRpcRequest_ :: Effect Boolean
foreign import isNotFound_ :: Exception.Error -> Boolean
foreign import isError_ :: Exception.Error -> Boolean

foreign import getRequestHeader_ :: EffectFn1 String (Nullable String)
foreign import getRequestUrl_ :: Effect String
foreign import getRequestIP_ :: EffectFn1 { xForwardedFor :: Boolean } (Nullable String)
foreign import getRequestHost_ :: EffectFn1 { xForwardedHost :: Boolean } String
foreign import getRequestProtocol_ :: EffectFn1 { xForwardedProto :: Boolean } String
foreign import getResponseHeader_ :: EffectFn1 String (Nullable String)
foreign import getResponseHeaders_ :: Effect (Object String)
foreign import getResponseStatus_ :: Effect Int
foreign import setResponseHeader_ :: EffectFn2 String String Unit
foreign import appendResponseHeader_ :: EffectFn2 String String Unit
foreign import removeResponseHeader_ :: EffectFn1 String Unit
foreign import clearResponseHeaders_ :: Effect Unit
foreign import setResponseStatus_ :: EffectFn1 Int Unit
foreign import getRequest_ :: Effect ApiRequest
foreign import getServerEnv_ :: EffectFn1 String (Nullable String)
foreign import getGlobalStartContextRaw_ :: Effect (Nullable Foreign)
foreign import readApiRequestText_ :: EffectFn1 ApiRequest (Promise String)
foreign import readApiRequestBytes_ :: EffectFn1 ApiRequest (Promise Uint8Array)
foreign import readApiRequestJson_ :: EffectFn1 ApiRequest (Promise Foreign)
foreign import readApiRequestFormData_ :: EffectFn1 ApiRequest (Promise FormData)
