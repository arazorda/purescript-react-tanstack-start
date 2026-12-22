-- | The current request and response, cookies, server environment variables, `ServerRef` and
-- | API routes. The Vite plugin keeps this module out of the browser's code.
module TanStack.Start.Server
  ( module Http
  , SameSitePolicy(..)
  , CookieOptions
  , defaultSecureCookieOptions
  , devCookieOptions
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
  ) where

import Prelude

import Control.Promise (Promise, fromAff, toAffE)
import Data.ArrayBuffer.Types (Uint8Array)
import Data.Either (Either(..))
import Data.JSDate (JSDate)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe, toNullable)
import Effect (Effect)
import Effect.Class (liftEffect)
import Effect.Ref (Ref)
import Effect.Ref as Ref
import Effect.Uncurried (EffectFn1, EffectFn2, EffectFn3, runEffectFn1, runEffectFn2, runEffectFn3)
import Effect.Unsafe (unsafePerformEffect)
import Foreign (Foreign)
import Foreign.Object (Object)
import TanStack.Router.Route (AbortSignal, RouteHandle)
import TanStack.Router.Serializable (class Wire, safeFromWire)
import TanStack.Start.Http (ApiRequest, ApiResponse, ApiResponseBody(..), CustomStatusCode, HttpStatus(..), RawStream, WebResponse, apiRequestBodyStream, apiRequestHeader, apiRequestHeaders, apiRequestMethod, apiRequestSearchParam, apiRequestSignal, apiRequestUrl, appendApiResponseHeader, bytesResponse, customStatus, customStatusCode, emptyResponse, htmlResponse, jsonRawResponse, jsonResponse, rawStream, rawTextStream, readWebResponseBytes, readWebResponseText, redirectResponse, sseResponse, statusCode, streamResponse, textResponse, toWebResponse, unwrapRawStream, webResponseBodyStream, webResponseHeader, webResponseHeaders, webResponseOk, webResponseStatus, withResponseHeader) as Http
import TanStack.Start.Http (ApiRequest, ApiResponse, HttpStatus, WebResponse, statusCode, toWebResponse)
import TanStack.Start.Middleware (RequestMiddlewareChain, noRequestMiddleware, toRawRequestMiddlewareArray)
import TanStack.Start.ServerM (ServerM, unsafeMkServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)
import Web.XHR.FormData (FormData)

-- | Exhaustive `SameSite` policy ADT making the browser-invalid combination
-- | `SameSite=None` without `Secure=true` unrepresentable.
data SameSitePolicy
  = SameSiteStrict
  | SameSiteLax
  | SameSiteNoneSecure

derive instance Eq SameSitePolicy

type CookieOptions =
  { httpOnly :: Boolean
  , secure :: Boolean
  , sameSite :: SameSitePolicy
  , path :: String
  , domain :: Maybe String
  , maxAge :: Maybe Int
  , expires :: Maybe JSDate
  , partitioned :: Boolean
  }

-- | Secure cookie defaults (`httpOnly: true`, `secure: true`, `sameSite: SameSiteLax`, `path: "/"`).
defaultSecureCookieOptions :: CookieOptions
defaultSecureCookieOptions =
  { httpOnly: true
  , secure: true
  , sameSite: SameSiteLax
  , path: "/"
  , domain: Nothing
  , maxAge: Nothing
  , expires: Nothing
  , partitioned: false
  }

-- | Cookie defaults for non-HTTPS local development (`secure: false`). Use `defaultSecureCookieOptions` in production.
devCookieOptions :: CookieOptions
devCookieOptions = defaultSecureCookieOptions { secure = false }

type RawCookieOptions =
  { httpOnly :: Boolean
  , secure :: Boolean
  , sameSite :: String
  , path :: String
  , domain :: Nullable String
  , maxAge :: Nullable Int
  , expires :: Nullable JSDate
  , partitioned :: Boolean
  }

encodeCookieOptions :: CookieOptions -> RawCookieOptions
encodeCookieOptions opts =
  let
    sameSiteStr = case opts.sameSite of
      SameSiteStrict -> "strict"
      SameSiteLax -> "lax"
      SameSiteNoneSecure -> "none"
    effectiveSecure = opts.secure || opts.partitioned || opts.sameSite == SameSiteNoneSecure
  in
    { httpOnly: opts.httpOnly
    , secure: effectiveSecure
    , sameSite: sameSiteStr
    , path: opts.path
    , domain: toNullable opts.domain
    , maxAge: toNullable opts.maxAge
    , expires: toNullable opts.expires
    , partitioned: opts.partitioned
    }

getRequestHeader :: String -> ServerM (Maybe String)
getRequestHeader name = liftEffect (toMaybe <$> runEffectFn1 getRequestHeader_ name)

getRequestHeaders :: ServerM (Object String)
getRequestHeaders = liftEffect getRequestHeaders_

getRequestUrl :: ServerM String
getRequestUrl = liftEffect getRequestUrl_

getRequestMethod :: ServerM String
getRequestMethod = liftEffect getRequestMethod_

-- | Read the current HTTP request's `AbortSignal` for cancelling long-running DB/HTTP work.
getRequestSignal :: ServerM AbortSignal
getRequestSignal = liftEffect getRequestSignal_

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
getCookie name = liftEffect (toMaybe <$> runEffectFn1 getCookie_ name)

getCookies :: ServerM (Object String)
getCookies = liftEffect getCookies_

-- | Set a cookie using `defaultSecureCookieOptions` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`).
setCookie :: String -> String -> ServerM Unit
setCookie name value = setCookieWithOptions name value defaultSecureCookieOptions

-- | Set a cookie with explicit security options.
setCookieWithOptions :: String -> String -> CookieOptions -> ServerM Unit
setCookieWithOptions name value opts =
  liftEffect (runEffectFn3 setCookieWithOptions_ name value (encodeCookieOptions opts))

-- | Delete a cookie with `defaultSecureCookieOptions`.
deleteCookie :: String -> ServerM Unit
deleteCookie name = deleteCookieWithOptions name defaultSecureCookieOptions

deleteCookieWithOptions :: String -> CookieOptions -> ServerM Unit
deleteCookieWithOptions name opts =
  liftEffect (runEffectFn2 deleteCookieWithOptions_ name (encodeCookieOptions opts))

-- | Read a server-only environment variable (`process.env[name]`).
-- | Strictly isolated to `ServerM` and blocked from client bundles.
getServerEnv :: String -> ServerM (Maybe String)
getServerEnv name = liftEffect (toMaybe <$> runEffectFn1 getServerEnv_ name)

-- | Read a required server-only environment variable without ever leaking `process.env` in errors.
requireServerEnv :: String -> ServerM (Either String String)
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

readServerRef :: forall a. ServerRef a -> ServerM a
readServerRef (ServerRef ref) = liftEffect (Ref.read ref)

writeServerRef :: forall a. a -> ServerRef a -> ServerM Unit
writeServerRef val (ServerRef ref) = liftEffect (Ref.write val ref)

modifyServerRef :: forall a. (a -> a) -> ServerRef a -> ServerM a
modifyServerRef f (ServerRef ref) = liftEffect (Ref.modify f ref)

-- | Read the raw request body text (e.g. for webhook HMAC signature verification).
readApiRequestText :: ApiRequest -> ServerM String
readApiRequestText req = unsafeMkServerM (toAffE (runEffectFn1 readApiRequestText_ req))

-- | Read the raw request body as a `Uint8Array` (e.g. binary uploads or HMAC over raw bytes).
readApiRequestBytes :: ApiRequest -> ServerM Uint8Array
readApiRequestBytes req = unsafeMkServerM (toAffE (runEffectFn1 readApiRequestBytes_ req))

-- | Safely parse the request body as JSON (`Left` on invalid JSON instead of throwing).
readApiRequestJson :: ApiRequest -> ServerM (Either String Foreign)
readApiRequestJson req =
  unsafeMkServerM (toAffE (runEffectFn3 readApiRequestJson_ Left Right req))

-- | Safely parse and validate the request JSON body into a PureScript type using `safeFromWire`.
readApiRequestJsonAs :: forall a. Wire a => ApiRequest -> ServerM (Either String a)
readApiRequestJsonAs req = map (_ >>= safeFromWire) (readApiRequestJson req)

-- | Safely parse the request body as `FormData` (`Left` on invalid multipart/form body).
readApiRequestFormData :: ApiRequest -> ServerM (Either String FormData)
readApiRequestFormData req =
  unsafeMkServerM (toAffE (runEffectFn3 readApiRequestFormData_ Left Right req))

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
  unsafeCoerce
    { middleware: toRawRequestMiddlewareArray cfg.middleware
    , get: handler cfg.get
    , post: handler cfg.post
    , put: handler cfg.put
    , patch: handler cfg.patch
    , delete: handler cfg.delete
    , head: handler cfg.head
    , options: handler cfg.options
    }
  where
  handler :: Maybe (ApiHandler params ctx) -> Nullable (ApiContext params ctx -> Effect (Promise WebResponse))
  handler = toNullable <<< map \fn ctx -> fromAff (map toWebResponse (unsafeRunServerM (fn ctx)))

foreign import getRequestHeader_ :: EffectFn1 String (Nullable String)
foreign import getRequestHeaders_ :: Effect (Object String)
foreign import getRequestUrl_ :: Effect String
foreign import getRequestMethod_ :: Effect String
foreign import getRequestSignal_ :: Effect AbortSignal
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
foreign import getCookie_ :: EffectFn1 String (Nullable String)
foreign import getCookies_ :: Effect (Object String)
foreign import setCookieWithOptions_ :: EffectFn3 String String RawCookieOptions Unit
foreign import deleteCookieWithOptions_ :: EffectFn2 String RawCookieOptions Unit
foreign import getServerEnv_ :: EffectFn1 String (Nullable String)
foreign import getGlobalStartContextRaw_ :: Effect (Nullable Foreign)
foreign import readApiRequestText_ :: EffectFn1 ApiRequest (Promise String)
foreign import readApiRequestBytes_ :: EffectFn1 ApiRequest (Promise Uint8Array)
foreign import readApiRequestJson_ :: EffectFn3 (String -> Either String Foreign) (Foreign -> Either String Foreign) ApiRequest (Promise (Either String Foreign))
foreign import readApiRequestFormData_ :: EffectFn3 (String -> Either String FormData) (FormData -> Either String FormData) ApiRequest (Promise (Either String FormData))
