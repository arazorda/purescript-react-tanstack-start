-- | Server-only HTTP request/response, secure cookies, server environment variables,
-- | request cancellation signals, process-global `ServerRef`, and full REST API routes.
-- |
-- | All operations run in `ServerM` (compile-time isolation) AND this module is blocked
-- | from client bundles by `vite-plugin-purescript-start` (build-time isolation).
module TanStack.Start.Server
  ( module Http
  , SameSitePolicy(..)
  , CookieOptions
  , defaultSecureCookieOptions
  , getRequestHeader
  , getRequestHeaders
  , getRequestUrl
  , getRequestMethod
  , getRequestSignal
  , setResponseHeader
  , appendResponseHeader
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
  , ApiRequest
  , apiRequestMethod
  , apiRequestUrl
  , apiRequestHeader
  , readApiRequestText
  , readApiRequestJson
  , readApiRequestFormData
  , ApiContext
  , ApiContextWithMiddleware
  , ApiRouteSpec
  , emptyApiRouteSpec
  , ApiRouteSpecWithMiddleware
  , emptyApiRouteSpecWithMiddleware
  , CompiledApiRouteSpec
  , defineApiRoute
  , defineApiRouteWithMiddleware
  ) where

import Prelude

import Control.Promise (Promise, fromAff, toAffE)
import Data.Either (Either(..))
import Data.Function.Uncurried (Fn2, runFn2)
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
import TanStack.Router.Route (AbortSignal, RouteHandle, routeId, routePath)
import TanStack.Start.FormData (FormData)
import TanStack.Start.Http (ApiResponse, HttpStatus(..), WebResponse, emptyResponse, jsonRawResponse, jsonResponse, statusCode, textResponse, toWebResponse, withResponseHeader) as Http
import TanStack.Start.Http (ApiResponse, HttpStatus, WebResponse, statusCode, toWebResponse)
import TanStack.Start.Middleware (RequestMiddlewareChain, toRawRequestMiddlewareArray)
import TanStack.Start.ServerM (ServerM, unsafeMkServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)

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
  }

type RawCookieOptions =
  { httpOnly :: Boolean
  , secure :: Boolean
  , sameSite :: String
  , path :: String
  , domain :: Nullable String
  , maxAge :: Nullable Int
  }

encodeCookieOptions :: CookieOptions -> RawCookieOptions
encodeCookieOptions opts =
  let
    sameSiteStr = case opts.sameSite of
      SameSiteStrict -> "strict"
      SameSiteLax -> "lax"
      SameSiteNoneSecure -> "none"
    effectiveSecure = case opts.sameSite of
      SameSiteNoneSecure -> true
      _ -> opts.secure
  in
    { httpOnly: opts.httpOnly
    , secure: effectiveSecure
    , sameSite: sameSiteStr
    , path: opts.path
    , domain: toNullable opts.domain
    , maxAge: toNullable opts.maxAge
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

setResponseHeader :: String -> String -> ServerM Unit
setResponseHeader name value = liftEffect (runEffectFn2 setResponseHeader_ name value)

appendResponseHeader :: String -> String -> ServerM Unit
appendResponseHeader name value = liftEffect (runEffectFn2 appendResponseHeader_ name value)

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

-- | Opaque Web `Request` passed into `defineApiRoute*` handlers for raw body / header access
-- | (e.g. Stripe webhook HMAC signature verification, REST POST/PATCH JSON parsing).
foreign import data ApiRequest :: Type

apiRequestMethod :: ApiRequest -> String
apiRequestMethod = apiRequestMethod_

apiRequestUrl :: ApiRequest -> String
apiRequestUrl = apiRequestUrl_

apiRequestHeader :: String -> ApiRequest -> Maybe String
apiRequestHeader name req = toMaybe (runFn2 apiRequestHeader_ name req)

-- | Read the raw request body text (e.g. for webhook HMAC signature verification).
readApiRequestText :: ApiRequest -> ServerM String
readApiRequestText req = unsafeMkServerM (toAffE (runEffectFn1 readApiRequestText_ req))

-- | Safely parse the request body as JSON (`Left` on invalid JSON instead of throwing).
readApiRequestJson :: ApiRequest -> ServerM (Either String Foreign)
readApiRequestJson req =
  unsafeMkServerM (toAffE (runEffectFn3 readApiRequestJson_ Left Right req))

-- | Safely parse the request body as `FormData` (`Left` on invalid multipart/form body).
readApiRequestFormData :: ApiRequest -> ServerM (Either String FormData)
readApiRequestFormData req =
  unsafeMkServerM (toAffE (runEffectFn3 readApiRequestFormData_ Left Right req))

type ApiContext (params :: Row Type) =
  { params :: Record params
  , request :: ApiRequest
  }

type ApiContextWithMiddleware (params :: Row Type) (ctx :: Row Type) =
  { params :: Record params
  , request :: ApiRequest
  , context :: Record ctx
  }

type ApiRouteSpec (params :: Row Type) =
  { get :: Maybe (ApiContext params -> ServerM ApiResponse)
  , post :: Maybe (ApiContext params -> ServerM ApiResponse)
  , put :: Maybe (ApiContext params -> ServerM ApiResponse)
  , patch :: Maybe (ApiContext params -> ServerM ApiResponse)
  , delete :: Maybe (ApiContext params -> ServerM ApiResponse)
  , head :: Maybe (ApiContext params -> ServerM ApiResponse)
  , options :: Maybe (ApiContext params -> ServerM ApiResponse)
  }

emptyApiRouteSpec :: forall params. ApiRouteSpec params
emptyApiRouteSpec =
  { get: Nothing
  , post: Nothing
  , put: Nothing
  , patch: Nothing
  , delete: Nothing
  , head: Nothing
  , options: Nothing
  }

type ApiRouteSpecWithMiddleware (params :: Row Type) (ctx :: Row Type) =
  { middleware :: RequestMiddlewareChain ctx
  , get :: Maybe (ApiContextWithMiddleware params ctx -> ServerM ApiResponse)
  , post :: Maybe (ApiContextWithMiddleware params ctx -> ServerM ApiResponse)
  , put :: Maybe (ApiContextWithMiddleware params ctx -> ServerM ApiResponse)
  , patch :: Maybe (ApiContextWithMiddleware params ctx -> ServerM ApiResponse)
  , delete :: Maybe (ApiContextWithMiddleware params ctx -> ServerM ApiResponse)
  , head :: Maybe (ApiContextWithMiddleware params ctx -> ServerM ApiResponse)
  , options :: Maybe (ApiContextWithMiddleware params ctx -> ServerM ApiResponse)
  }

emptyApiRouteSpecWithMiddleware
  :: forall params ctx
   . RequestMiddlewareChain ctx
  -> ApiRouteSpecWithMiddleware params ctx
emptyApiRouteSpecWithMiddleware middleware =
  { middleware
  , get: Nothing
  , post: Nothing
  , put: Nothing
  , patch: Nothing
  , delete: Nothing
  , head: Nothing
  , options: Nothing
  }

foreign import data CompiledApiRouteSpec :: Type

-- | Define a server-side REST API route bound to a generated `RouteHandle`.
defineApiRoute
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
  -> ApiRouteSpec params
  -> CompiledApiRouteSpec
defineApiRoute handle spec =
  unsafeCoerce
    { routePath: routePath handle
    , routeId: routeId handle
    , middleware: toNullable (Nothing :: Maybe (Array Foreign))
    , get: toNullable $ map wrapHandler spec.get
    , post: toNullable $ map wrapHandler spec.post
    , put: toNullable $ map wrapHandler spec.put
    , patch: toNullable $ map wrapHandler spec.patch
    , delete: toNullable $ map wrapHandler spec.delete
    , head: toNullable $ map wrapHandler spec.head
    , options: toNullable $ map wrapHandler spec.options
    }
  where
  wrapHandler
    :: (ApiContext params -> ServerM ApiResponse)
    -> ApiContext params
    -> Effect (Promise WebResponse)
  wrapHandler fn ctx =
    fromAff (map toWebResponse (unsafeRunServerM (fn ctx)))

-- | Define a server-side REST API route protected by a typed `RequestMiddlewareChain`.
defineApiRouteWithMiddleware
  :: forall path params search routeCtx mwCtx ssr
   . RouteHandle path params search routeCtx ssr
  -> ApiRouteSpecWithMiddleware params mwCtx
  -> CompiledApiRouteSpec
defineApiRouteWithMiddleware handle spec =
  unsafeCoerce
    { routePath: routePath handle
    , routeId: routeId handle
    , middleware: toNullable $ Just (toRawRequestMiddlewareArray spec.middleware)
    , get: toNullable $ map wrapHandler spec.get
    , post: toNullable $ map wrapHandler spec.post
    , put: toNullable $ map wrapHandler spec.put
    , patch: toNullable $ map wrapHandler spec.patch
    , delete: toNullable $ map wrapHandler spec.delete
    , head: toNullable $ map wrapHandler spec.head
    , options: toNullable $ map wrapHandler spec.options
    }
  where
  wrapHandler
    :: (ApiContextWithMiddleware params mwCtx -> ServerM ApiResponse)
    -> ApiContextWithMiddleware params mwCtx
    -> Effect (Promise WebResponse)
  wrapHandler fn ctx =
    fromAff (map toWebResponse (unsafeRunServerM (fn ctx)))

foreign import getRequestHeader_ :: EffectFn1 String (Nullable String)
foreign import getRequestHeaders_ :: Effect (Object String)
foreign import getRequestUrl_ :: Effect String
foreign import getRequestMethod_ :: Effect String
foreign import getRequestSignal_ :: Effect AbortSignal
foreign import setResponseHeader_ :: EffectFn2 String String Unit
foreign import appendResponseHeader_ :: EffectFn2 String String Unit
foreign import setResponseStatus_ :: EffectFn1 Int Unit
foreign import getCookie_ :: EffectFn1 String (Nullable String)
foreign import getCookies_ :: Effect (Object String)
foreign import setCookieWithOptions_ :: EffectFn3 String String RawCookieOptions Unit
foreign import deleteCookieWithOptions_ :: EffectFn2 String RawCookieOptions Unit
foreign import getServerEnv_ :: EffectFn1 String (Nullable String)
foreign import getGlobalStartContextRaw_ :: Effect (Nullable Foreign)
foreign import apiRequestMethod_ :: ApiRequest -> String
foreign import apiRequestUrl_ :: ApiRequest -> String
foreign import apiRequestHeader_ :: Fn2 String ApiRequest (Nullable String)
foreign import readApiRequestText_ :: EffectFn1 ApiRequest (Promise String)
foreign import readApiRequestJson_ :: EffectFn3 (String -> Either String Foreign) (Foreign -> Either String Foreign) ApiRequest (Promise (Either String Foreign))
foreign import readApiRequestFormData_ :: EffectFn3 (String -> Either String FormData) (FormData -> Either String FormData) ApiRequest (Promise (Either String FormData))
