-- | Server-only HTTP request, response, cookie, status, and API route handler utilities.
-- |
-- | All operations run in `ServerM` so they cannot be invoked from client components.
module TanStack.Start.Server
  ( HttpStatus(..)
  , statusCode
  , getRequestHeader
  , getRequestHeaders
  , getRequestUrl
  , setResponseHeader
  , appendResponseHeader
  , setResponseStatus
  , getCookie
  , setCookie
  , deleteCookie
  , ServerRef
  , createServerRef
  , readServerRef
  , writeServerRef
  , modifyServerRef
  , ApiResponse
  , jsonResponse
  , textResponse
  , ApiContext
  , ApiRouteSpec
  , CompiledApiRouteSpec
  , defineApiRoute
  ) where

import Prelude

import Control.Promise (Promise, fromAff)
import Data.Maybe (Maybe)
import Data.Nullable (Nullable, toMaybe, toNullable)
import Effect (Effect)
import Effect.Class (liftEffect)
import Effect.Ref (Ref)
import Effect.Ref as Ref
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Effect.Unsafe (unsafePerformEffect)
import Foreign.Object (Object)
import Foreign.Object as Object
import TanStack.Router.Route (RouteHandle, routePath)
import TanStack.Router.Serializable (class Wire, toWire)
import TanStack.Start.ServerM (ServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)

-- | Exhaustive HTTP status ADT so invalid status codes (e.g. -1, 99999) are unrepresentable.
data HttpStatus
  = StatusOK
  | StatusCreated
  | StatusAccepted
  | StatusNoContent
  | StatusMovedPermanently
  | StatusFound
  | StatusSeeOther
  | StatusNotModified
  | StatusBadRequest
  | StatusUnauthorized
  | StatusForbidden
  | StatusNotFound
  | StatusMethodNotAllowed
  | StatusConflict
  | StatusUnprocessableEntity
  | StatusTooManyRequests
  | StatusInternalServerError
  | StatusBadGateway
  | StatusServiceUnavailable

derive instance Eq HttpStatus

statusCode :: HttpStatus -> Int
statusCode = case _ of
  StatusOK -> 200
  StatusCreated -> 201
  StatusAccepted -> 202
  StatusNoContent -> 204
  StatusMovedPermanently -> 301
  StatusFound -> 302
  StatusSeeOther -> 303
  StatusNotModified -> 304
  StatusBadRequest -> 400
  StatusUnauthorized -> 401
  StatusForbidden -> 403
  StatusNotFound -> 404
  StatusMethodNotAllowed -> 405
  StatusConflict -> 409
  StatusUnprocessableEntity -> 422
  StatusTooManyRequests -> 429
  StatusInternalServerError -> 500
  StatusBadGateway -> 502
  StatusServiceUnavailable -> 503

getRequestHeader :: String -> ServerM (Maybe String)
getRequestHeader name = liftEffect (toMaybe <$> runEffectFn1 getRequestHeader_ name)

getRequestHeaders :: ServerM (Object String)
getRequestHeaders = liftEffect getRequestHeaders_

getRequestUrl :: ServerM String
getRequestUrl = liftEffect getRequestUrl_

setResponseHeader :: String -> String -> ServerM Unit
setResponseHeader name value = liftEffect (runEffectFn2 setResponseHeader_ name value)

appendResponseHeader :: String -> String -> ServerM Unit
appendResponseHeader name value = liftEffect (runEffectFn2 appendResponseHeader_ name value)

setResponseStatus :: HttpStatus -> ServerM Unit
setResponseStatus status = liftEffect (runEffectFn1 setResponseStatus_ (statusCode status))

getCookie :: String -> ServerM (Maybe String)
getCookie name = liftEffect (toMaybe <$> runEffectFn1 getCookie_ name)

setCookie :: String -> String -> ServerM Unit
setCookie name value = liftEffect (runEffectFn2 setCookie_ name value)

deleteCookie :: String -> ServerM Unit
deleteCookie name = liftEffect (runEffectFn1 deleteCookie_ name)

-- | A server-scoped mutable reference. Operations run exclusively in `ServerM`,
-- | so client components cannot read or mutate server state, and app code never
-- | needs `unsafePerformEffect` to define module-level server stores.
newtype ServerRef a = ServerRef (Ref a)

createServerRef :: forall a. a -> ServerRef a
createServerRef initial = ServerRef (unsafePerformEffect (Ref.new initial))

readServerRef :: forall a. ServerRef a -> ServerM a
readServerRef (ServerRef ref) = liftEffect (Ref.read ref)

writeServerRef :: forall a. a -> ServerRef a -> ServerM Unit
writeServerRef val (ServerRef ref) = liftEffect (Ref.write val ref)

modifyServerRef :: forall a. (a -> a) -> ServerRef a -> ServerM a
modifyServerRef f (ServerRef ref) = liftEffect (Ref.modify f ref)

type ApiResponse =
  { status :: HttpStatus
  , headers :: Object String
  , body :: String
  }

-- | Create a JSON HTTP response from any `Wire`-safe PureScript value.
jsonResponse :: forall a. Wire a => HttpStatus -> a -> ApiResponse
jsonResponse status value =
  { status
  , headers: Object.singleton "content-type" "application/json; charset=utf-8"
  , body: jsonStringify_ (toWire value)
  }

-- | Create a plain-text HTTP response.
textResponse :: HttpStatus -> String -> ApiResponse
textResponse status body =
  { status
  , headers: Object.singleton "content-type" "text/plain; charset=utf-8"
  , body
  }

type ApiContext (params :: Row Type) =
  { params :: Record params
  }

type ApiRouteSpec (params :: Row Type) =
  { get :: Maybe (ApiContext params -> ServerM ApiResponse)
  , post :: Maybe (ApiContext params -> ServerM ApiResponse)
  , put :: Maybe (ApiContext params -> ServerM ApiResponse)
  , delete :: Maybe (ApiContext params -> ServerM ApiResponse)
  }

foreign import data WebResponse :: Type
foreign import data CompiledApiRouteSpec :: Type

-- | Define a server-side API route bound to a generated `RouteHandle`.
defineApiRoute
  :: forall path params search
   . RouteHandle path params search
  -> ApiRouteSpec params
  -> CompiledApiRouteSpec
defineApiRoute handle spec =
  unsafeCoerce
    { routePath: routePath handle
    , get: toNullable $ map wrapHandler spec.get
    , post: toNullable $ map wrapHandler spec.post
    , put: toNullable $ map wrapHandler spec.put
    , delete: toNullable $ map wrapHandler spec.delete
    }
  where
  wrapHandler
    :: (ApiContext params -> ServerM ApiResponse)
    -> ApiContext params
    -> Effect (Promise WebResponse)
  wrapHandler fn ctx =
    fromAff (map toRawResponse (unsafeRunServerM (fn ctx)))

  toRawResponse :: ApiResponse -> WebResponse
  toRawResponse res = toWebResponse_
    { status: statusCode res.status
    , headers: res.headers
    , body: res.body
    }

foreign import getRequestHeader_ :: EffectFn1 String (Nullable String)
foreign import getRequestHeaders_ :: Effect (Object String)
foreign import getRequestUrl_ :: Effect String
foreign import setResponseHeader_ :: EffectFn2 String String Unit
foreign import appendResponseHeader_ :: EffectFn2 String String Unit
foreign import setResponseStatus_ :: EffectFn1 Int Unit
foreign import getCookie_ :: EffectFn1 String (Nullable String)
foreign import setCookie_ :: EffectFn2 String String Unit
foreign import deleteCookie_ :: EffectFn1 String Unit
foreign import toWebResponse_ :: { status :: Int, headers :: Object String, body :: String } -> WebResponse
foreign import jsonStringify_ :: forall a. a -> String
