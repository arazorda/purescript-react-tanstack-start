-- | Server-only HTTP request, response, cookie, and API route handler utilities.
-- |
-- | All operations run in `ServerM` so they cannot be invoked from client components.
module TanStack.Start.Server
  ( getRequestHeader
  , getRequestHeaders
  , getRequestUrl
  , setResponseHeader
  , appendResponseHeader
  , setResponseStatus
  , getCookie
  , setCookie
  , deleteCookie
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
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Foreign.Object (Object)
import Foreign.Object as Object
import TanStack.Router.Route (RouteHandle)
import TanStack.Router.Serializable (class Serializable)
import TanStack.Start.ServerM (ServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)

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

setResponseStatus :: Int -> ServerM Unit
setResponseStatus status = liftEffect (runEffectFn1 setResponseStatus_ status)

getCookie :: String -> ServerM (Maybe String)
getCookie name = liftEffect (toMaybe <$> runEffectFn1 getCookie_ name)

setCookie :: String -> String -> ServerM Unit
setCookie name value = liftEffect (runEffectFn2 setCookie_ name value)

deleteCookie :: String -> ServerM Unit
deleteCookie name = liftEffect (runEffectFn1 deleteCookie_ name)

type ApiResponse =
  { status :: Int
  , headers :: Object String
  , body :: String
  }

-- | Create a JSON HTTP response from any `Serializable` PureScript value.
jsonResponse :: forall a. Serializable a => Int -> a -> ApiResponse
jsonResponse status value =
  { status
  , headers: Object.singleton "content-type" "application/json; charset=utf-8"
  , body: jsonStringify_ value
  }

-- | Create a plain-text HTTP response.
textResponse :: Int -> String -> ApiResponse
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
defineApiRoute _ spec =
  unsafeCoerce
    { get: toNullable $ map wrapHandler spec.get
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
    fromAff (map toWebResponse_ (unsafeRunServerM (fn ctx)))

foreign import getRequestHeader_ :: EffectFn1 String (Nullable String)
foreign import getRequestHeaders_ :: Effect (Object String)
foreign import getRequestUrl_ :: Effect String
foreign import setResponseHeader_ :: EffectFn2 String String Unit
foreign import appendResponseHeader_ :: EffectFn2 String String Unit
foreign import setResponseStatus_ :: EffectFn1 Int Unit
foreign import getCookie_ :: EffectFn1 String (Nullable String)
foreign import setCookie_ :: EffectFn2 String String Unit
foreign import deleteCookie_ :: EffectFn1 String Unit
foreign import toWebResponse_ :: ApiResponse -> WebResponse
foreign import jsonStringify_ :: forall a. a -> String
