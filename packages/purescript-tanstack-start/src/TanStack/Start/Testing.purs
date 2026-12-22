-- | Test helpers for PureScript unit tests (`test/`).
-- |
-- | Deliberately NOT re-exported from `TanStack.Start`, so `strict: true` prevents
-- | production code under `src/` from importing it while test suites can exercise
-- | `ServerM` functions and `ApiHandler`s directly inside a real Start request scope.
module TanStack.Start.Testing
  ( TestRequestOptions
  , defaultTestRequest
  , mkTestRequest
  , runTestServerM
  , runTestServerMWithRequest
  , runTestApiHandler
  ) where

import Prelude

import Control.Promise (Promise, fromAff, toAffE)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toNullable)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Uncurried (EffectFn2, runEffectFn2)
import Foreign.Object (Object)
import Foreign.Object as Object
import TanStack.Start.Http (ApiRequest, WebResponse, toWebResponse)
import TanStack.Start.Server (ApiContext, ApiHandler)
import TanStack.Start.ServerM (ServerM, unsafeRunServerM)

type TestRequestOptions =
  { method :: String
  , url :: String
  , headers :: Object String
  , body :: Maybe String
  }

defaultTestRequest :: TestRequestOptions
defaultTestRequest =
  { method: "GET"
  , url: "http://localhost:3000/"
  , headers: Object.empty
  , body: Nothing
  }

-- | Construct a Web `ApiRequest` for unit tests.
mkTestRequest :: TestRequestOptions -> ApiRequest
mkTestRequest opts = mkTestRequest_
  { method: opts.method
  , url: opts.url
  , headers: opts.headers
  , body: toNullable opts.body
  }

-- | Execute a `ServerM` computation in a test without a request context.
runTestServerM :: forall a. ServerM a -> Aff a
runTestServerM = unsafeRunServerM

-- | Execute a `ServerM` computation inside a real TanStack Start request scope so
-- | `getRequestHeader`, `getCookie`, `setResponseHeader`, `setCookie`, etc. all work.
runTestServerMWithRequest :: forall a. ApiRequest -> ServerM a -> Aff a
runTestServerMWithRequest req action =
  toAffE (runEffectFn2 runWithStartRequest_ req (fromAff (unsafeRunServerM action)))

-- | Execute an `ApiHandler` inside a real TanStack Start request scope and return its
-- | reconciled `WebResponse` (including any cookies/headers set via `ServerM` helpers).
runTestApiHandler
  :: forall params ctx
   . ApiHandler params ctx
  -> ApiContext params ctx
  -> Aff WebResponse
runTestApiHandler handler ctx =
  toAffE (runEffectFn2 runApiHandlerInScope_ ctx.request (fromAff (map toWebResponse (unsafeRunServerM (handler ctx)))))

foreign import mkTestRequest_
  :: { method :: String, url :: String, headers :: Object String, body :: Nullable String }
  -> ApiRequest

foreign import runWithStartRequest_ :: forall a. EffectFn2 ApiRequest (Effect (Promise a)) (Promise a)
foreign import runApiHandlerInScope_ :: EffectFn2 ApiRequest (Effect (Promise WebResponse)) (Promise WebResponse)
