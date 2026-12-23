-- | Test helpers for PureScript unit tests (`test/`).
-- |
-- | Deliberately NOT re-exported from `TanStack.Start`, so `strict: true` prevents
-- | production code under `src/` from importing it while test suites can exercise
-- | `ServerM`, `PublicServerM`, `ApiHandler`s, and `CompiledApiRouteSpec`s directly
-- | inside a real Start request scope.
module TanStack.Start.Testing
  ( TestRequestOptions
  , TestBytesRequestOptions
  , defaultTestRequest
  , mkTestRequest
  , mkTestBytesRequest
  , withTestServerEnv
  , runTestServerM
  , runTestPublicServerM
  , runTestServerMWithRequest
  , runTestApiHandler
  , runTestApiRoute
  , runTestApiRouteWithContext
  ) where

import Prelude

import Control.Promise (Promise)
import TanStack.Router.Promise (fromAff, toAffE)
import Data.ArrayBuffer.Types (Uint8Array)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toNullable)
import Effect (Effect)
import Effect.Aff (Aff, bracket)
import Effect.Class (liftEffect)
import Effect.Uncurried (EffectFn1, EffectFn2, EffectFn4, runEffectFn1, runEffectFn2, runEffectFn4)
import Foreign (Foreign)
import Foreign.Object (Object)
import Foreign.Object as Object
import TanStack.Start.Http (ApiRequest, WebResponse, toWebResponse)
import TanStack.Start.Server (ApiContext, ApiHandler, CompiledApiRouteSpec)
import TanStack.Start.ServerM (PublicServerM, ServerM, unsafeRunPublicServerM, unsafeRunServerM)

type TestRequestOptions =
  { method :: String
  , url :: String
  , headers :: Object String
  , body :: Maybe String
  }

type TestBytesRequestOptions =
  { method :: String
  , url :: String
  , headers :: Object String
  , body :: Uint8Array
  }

defaultTestRequest :: TestRequestOptions
defaultTestRequest =
  { method: "GET"
  , url: "http://localhost:3000/"
  , headers: Object.empty
  , body: Nothing
  }

-- | Construct a Web `ApiRequest` with an optional UTF-8 text body for unit tests.
mkTestRequest :: TestRequestOptions -> ApiRequest
mkTestRequest opts = mkTestRequest_
  { method: opts.method
  , url: opts.url
  , headers: opts.headers
  , body: toNullable opts.body
  }

-- | Construct a Web `ApiRequest` with a raw binary `Uint8Array` body (e.g. for testing
-- | webhook signature verification or binary uploads via `readApiRequestBytes`).
mkTestBytesRequest :: TestBytesRequestOptions -> ApiRequest
mkTestBytesRequest = mkTestBytesRequest_

-- | Run an `Aff` test action with scoped `process.env` overrides (`Just value` sets,
-- | `Nothing` unsets), always restoring the exact previous environment on completion,
-- | failure, or cancellation.
withTestServerEnv :: forall a. Object (Maybe String) -> Aff a -> Aff a
withTestServerEnv overrides action =
  bracket
    (liftEffect (runEffectFn1 applyEnvOverrides_ (map toNullable overrides)))
    (\snapshot -> liftEffect (runEffectFn1 restoreEnvSnapshot_ snapshot))
    (\_ -> action)

-- | Execute a `ServerM` computation in a test without a request context.
runTestServerM :: forall a. ServerM a -> Aff a
runTestServerM = unsafeRunServerM

-- | Execute a `PublicServerM` computation directly in a unit test.
runTestPublicServerM :: forall a. PublicServerM a -> Aff a
runTestPublicServerM = unsafeRunPublicServerM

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
  toAffE (runEffectFn2 runApiHandlerInScope_ ctx.request (fromAff (unsafeRunServerM (handler ctx) >>= liftEffect <<< toWebResponse)))

-- | Dispatch a `CompiledApiRouteSpec` (`Routes.Api.*.apiRoute`) by HTTP method inside a
-- | real TanStack Start request scope, returning `405 Method Not Allowed` with an `Allow`
-- | header for unhandled methods and reconciling `ServerM` response headers/cookies/status.
runTestApiRoute
  :: CompiledApiRouteSpec
  -> { params :: Object String, request :: ApiRequest }
  -> Aff WebResponse
runTestApiRoute spec ctx =
  runTestApiRouteWithContext spec { params: ctx.params, request: ctx.request, context: {} }

-- | Like `runTestApiRoute`, seeding initial middleware `context` for routes that expect
-- | context from global request middleware.
runTestApiRouteWithContext
  :: forall ctx
   . CompiledApiRouteSpec
  -> { params :: Object String, request :: ApiRequest, context :: Record ctx }
  -> Aff WebResponse
runTestApiRouteWithContext spec ctx =
  toAffE (runEffectFn4 runApiRouteInScope_ spec ctx.params ctx.request ctx.context)

foreign import mkTestRequest_
  :: { method :: String, url :: String, headers :: Object String, body :: Nullable String }
  -> ApiRequest

foreign import mkTestBytesRequest_ :: TestBytesRequestOptions -> ApiRequest
foreign import applyEnvOverrides_ :: EffectFn1 (Object (Nullable String)) Foreign
foreign import restoreEnvSnapshot_ :: EffectFn1 Foreign Unit
foreign import runWithStartRequest_ :: forall a. EffectFn2 ApiRequest (Effect (Promise a)) (Promise a)
foreign import runApiHandlerInScope_ :: EffectFn2 ApiRequest (Effect (Promise WebResponse)) (Promise WebResponse)
foreign import runApiRouteInScope_
  :: forall ctx
   . EffectFn4 CompiledApiRouteSpec (Object String) ApiRequest (Record ctx) (Promise WebResponse)
