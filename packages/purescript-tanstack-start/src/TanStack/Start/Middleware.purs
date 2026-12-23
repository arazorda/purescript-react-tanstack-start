-- | Middleware for server functions and for requests.
-- |
-- | Each middleware says which context it needs and which it adds, and the compiler checks the
-- | chain. It either calls `next`, or stops with a redirect, "not found" or a response.
-- purs-backend-es must not inline these: the Vite plugin rewrites calls to them, and an
-- inlined call would leave server code in the client bundle.
-- @inline export createFunctionMiddleware never
-- @inline export createRequestMiddleware never
module TanStack.Start.Middleware
  ( HandlerType(..)
  , parseHandlerType
  , FunctionMiddleware
  , RequestMiddleware
  , MiddlewareChain
  , RequestMiddlewareChain
  , RawMiddleware
  , RequestPhase
  , FunctionPhase
  , NextResult
  , RequestNextResult
  , FunctionNextResult
  , nextResultStatus
  , nextResultHeader
  , setNextResultHeader
  , appendNextResultHeader
  , MiddlewareOutcome(..)
  , continue
  , createFunctionMiddleware
  , createRequestMiddleware
  , liftRequestMiddleware
  , noFunctionMiddleware
  , singleMiddleware
  , composeMiddleware
  , noRequestMiddleware
  , singleRequestMiddleware
  , composeRequestMiddleware
  , withServerMiddleware
  , unsafeSeedMiddlewareChain
  , unsafeSeedRequestMiddlewareChain
  , toRawMiddlewareArray
  , toRawRequestMiddlewareArray
  , runMiddlewareOutcome
  , awaitNext
  , runMiddlewareServer
  , runRequestMiddlewareServer
  , runLiftedRequestMiddlewareServer
  , notRewritten
  ) where

import Prelude

import Control.Promise (Promise)
import TanStack.Router.Promise (fromAff, toAff')
import Data.Maybe (Maybe)
import Data.Nullable (Nullable, toMaybe)
import Effect (Effect)
import Effect.Class (liftEffect)
import Effect.Exception (Error)
import Effect.Uncurried (EffectFn2, EffectFn3, runEffectFn2, runEffectFn3)
import Foreign (Foreign)
import Prim.Row (class Nub, class Union)
import TanStack.Router.Route (AbortSignal, CompiledRouteSpec, RedirectTarget)
import TanStack.Start.Http (ApiRequest, ApiResponse, WebResponse, toWebResponse)
import TanStack.Start.ServerM (ServerM, hideErrors, throwServerNotFound, throwServerRedirect, unsafeMkServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)

-- | Whether a request middleware is handling a server function RPC or a router page/API request.
data HandlerType
  = ServerFnHandler
  | RouterHandler

derive instance Eq HandlerType

parseHandlerType :: String -> HandlerType
parseHandlerType = case _ of
  "serverFn" -> ServerFnHandler
  _ -> RouterHandler

-- | Phantom phase tag for HTTP request middleware (`createRequestMiddleware`).
data RequestPhase

-- | Phantom phase tag for server-function middleware (`createFunctionMiddleware`).
data FunctionPhase

-- | Opaque continuation result returned exclusively by calling `next`, tagged by middleware phase.
foreign import data NextResult :: Type -> Type

type RequestNextResult = NextResult RequestPhase
type FunctionNextResult = NextResult FunctionPhase

-- | Read the HTTP status code of the downstream response after calling `next` in request middleware.
nextResultStatus :: NextResult RequestPhase -> Int
nextResultStatus = nextResultStatus_

-- | Read a header from the downstream response after calling `next` in request middleware.
nextResultHeader :: String -> NextResult RequestPhase -> ServerM (Maybe String)
nextResultHeader name res = liftEffect (toMaybe <$> runEffectFn2 nextResultHeader_ name res)

-- | Set a header on the downstream response after calling `next` in request middleware.
setNextResultHeader :: String -> String -> NextResult RequestPhase -> ServerM Unit
setNextResultHeader name value res = liftEffect (runEffectFn3 setNextResultHeader_ name value res)

-- | Append a header on the downstream response after calling `next` in request middleware.
appendNextResultHeader :: String -> String -> NextResult RequestPhase -> ServerM Unit
appendNextResultHeader name value res = liftEffect (runEffectFn3 appendNextResultHeader_ name value res)

-- | Exhaustive outcome of a server middleware step.
-- | Forces every code path to either continue via `next` or explicitly short-circuit.
data MiddlewareOutcome phase
  = Continue (NextResult phase)
  | ShortCircuitRedirect RedirectTarget
  | ShortCircuitNotFound
  | ShortCircuitResponse ApiResponse

-- | Convenience helper to continue the middleware chain after calling `next`.
continue :: forall phase. ServerM (NextResult phase) -> ServerM (MiddlewareOutcome phase)
continue = map Continue

-- | A server-function middleware requiring `reqCtx` and providing `addedCtx`.
foreign import data FunctionMiddleware :: Row Type -> Row Type -> Type

-- | A request middleware requiring `reqCtx` and providing `addedCtx`.
foreign import data RequestMiddleware :: Row Type -> Row Type -> Type

-- | Type-checked sequence of function middleware whose cumulative provided context is `outCtx`.
newtype MiddlewareChain (outCtx :: Row Type) = MiddlewareChain (Array RawMiddleware)

type role MiddlewareChain nominal

-- | Type-checked sequence of request middleware whose cumulative provided context is `outCtx`.
newtype RequestMiddlewareChain (outCtx :: Row Type) = RequestMiddlewareChain (Array RawMiddleware)

type role RequestMiddlewareChain nominal

foreign import data RawMiddleware :: Type

-- | Internal bridge converting a `MiddlewareOutcome` into either the `NextResult`,
-- | a TanStack `redirect`/`notFound` signal, or a short-circuit Web `Response`.
runMiddlewareOutcome :: forall phase. MiddlewareOutcome phase -> ServerM (NextResult phase)
runMiddlewareOutcome = case _ of
  Continue res -> pure res
  ShortCircuitRedirect target -> throwServerRedirect target
  ShortCircuitNotFound -> throwServerNotFound
  ShortCircuitResponse apiRes -> responseAsNextResult_ <$> liftEffect (toWebResponse apiRes)

-- | TanStack rejects next() with the original redirect Response or notFound
-- | object. Preserve it across Aff so the outer router can recognize it.
awaitNext :: forall phase. Effect (Promise (NextResult phase)) -> ServerM (NextResult phase)
awaitNext next = unsafeMkServerM (liftEffect next >>= toAff' nextError_)

-- | Internal bridge helper used by `vite-plugin-purescript-start` transformed function middleware.
-- | Throws non-redirect short-circuit `Response`s with `x-tss-raw: thrown` so TanStack Start
-- | never treats middleware rejections as successful `RawServerFn` responses.
runMiddlewareServer :: ServerM (MiddlewareOutcome FunctionPhase) -> Effect (Promise (NextResult FunctionPhase))
runMiddlewareServer m =
  throwServerFnShortCircuit_ <<< hideErrors <<< restoreNextError_
    <$> fromAff (unsafeRunServerM (m >>= runMiddlewareOutcome))

-- | Internal bridge helper used by `vite-plugin-purescript-start` transformed request middleware.
-- | Marks non-redirect short-circuit `Response`s on server-function RPC requests with
-- | `x-tss-raw: thrown` so TanStack's client RPC fetcher never parses error JSON as Wire output.
runRequestMiddlewareServer :: Boolean -> ServerM (MiddlewareOutcome RequestPhase) -> Effect (Promise (NextResult RequestPhase))
runRequestMiddlewareServer isServerFn m =
  markServerFnShortCircuit_ isServerFn <<< hideErrors <<< restoreNextError_
    <$> fromAff (unsafeRunServerM (m >>= runMiddlewareOutcome))

-- | Internal bridge helper used when a `RequestMiddleware` is lifted into a `ServerFn` pipeline.
runLiftedRequestMiddlewareServer :: ServerM (MiddlewareOutcome RequestPhase) -> Effect (Promise (NextResult RequestPhase))
runLiftedRequestMiddlewareServer m =
  throwServerFnShortCircuit_ <<< hideErrors <<< restoreNextError_
    <$> fromAff (unsafeRunServerM (m >>= runMiddlewareOutcome))

-- | The body of the functions that the Vite plugin rewrites.
foreign import notRewritten :: forall a. String -> a

foreign import nextError_ :: Foreign -> Error
foreign import restoreNextError_ :: forall phase. Promise (NextResult phase) -> Promise (NextResult phase)
foreign import markServerFnShortCircuit_ :: forall phase. Boolean -> Promise (NextResult phase) -> Promise (NextResult phase)
foreign import throwServerFnShortCircuit_ :: forall phase. Promise (NextResult phase) -> Promise (NextResult phase)
foreign import responseAsNextResult_ :: forall phase. WebResponse -> NextResult phase
foreign import nextResultStatus_ :: NextResult RequestPhase -> Int
foreign import nextResultHeader_ :: EffectFn2 String (NextResult RequestPhase) (Nullable String)
foreign import setNextResultHeader_ :: EffectFn3 String String (NextResult RequestPhase) Unit
foreign import appendNextResultHeader_ :: EffectFn3 String String (NextResult RequestPhase) Unit

-- | Define a server-function middleware that runs on the server and injects `addedCtx`.
createFunctionMiddleware
  :: forall reqCtx addedCtx
   . { server ::
         { method :: String
         , signal :: AbortSignal
         , context :: Record reqCtx
         , next :: Record addedCtx -> ServerM (NextResult FunctionPhase)
         }
         -> ServerM (MiddlewareOutcome FunctionPhase)
     }
  -> FunctionMiddleware reqCtx addedCtx
createFunctionMiddleware _ = notRewritten "createFunctionMiddleware"

-- | Define a request middleware that runs for HTTP requests (global `Start.purs`, page
-- | `withServerMiddleware`, or per-route API middleware) and injects `addedCtx`.
createRequestMiddleware
  :: forall reqCtx addedCtx
   . { server ::
         { request :: ApiRequest
         , pathname :: String
         , handlerType :: HandlerType
         , context :: Record reqCtx
         , next :: Record addedCtx -> ServerM (NextResult RequestPhase)
         }
         -> ServerM (MiddlewareOutcome RequestPhase)
     }
  -> RequestMiddleware reqCtx addedCtx
createRequestMiddleware _ = notRewritten "createRequestMiddleware"

-- | Use a `RequestMiddleware` inside a `FunctionMiddleware` / `ServerFn` chain.
-- |
-- | Note: inside a server function pipeline, `NextResult` wraps the function result rather than
-- | an HTTP `Response`, so `setNextResultHeader`/`appendNextResultHeader` are no-ops; use
-- | `setResponseHeader`/`appendResponseHeader` from `TanStack.Start` to modify response headers
-- | across both request and server-function pipelines.
liftRequestMiddleware :: forall reqCtx addedCtx. RequestMiddleware reqCtx addedCtx -> FunctionMiddleware reqCtx addedCtx
liftRequestMiddleware = unsafeCoerce

-- | An empty function middleware chain.
noFunctionMiddleware :: MiddlewareChain ()
noFunctionMiddleware = MiddlewareChain []

-- | Lift a single root function middleware (requiring `()`) into a `MiddlewareChain`.
singleMiddleware :: forall addedCtx. FunctionMiddleware () addedCtx -> MiddlewareChain addedCtx
singleMiddleware mw = MiddlewareChain [ unsafeCoerce mw ]

-- | Append a function middleware to a chain, checking requirements and rejecting duplicate fields.
composeMiddleware
  :: forall prevCtx reqCtx rest addedCtx nextCtx
   . Union reqCtx rest prevCtx
  => Union prevCtx addedCtx nextCtx
  => Nub nextCtx nextCtx
  => MiddlewareChain prevCtx
  -> FunctionMiddleware reqCtx addedCtx
  -> MiddlewareChain nextCtx
composeMiddleware (MiddlewareChain mws) mw =
  MiddlewareChain (mws <> [ unsafeCoerce mw ])

-- | An empty request middleware chain.
noRequestMiddleware :: RequestMiddlewareChain ()
noRequestMiddleware = RequestMiddlewareChain []

-- | Lift a single root request middleware (requiring `()`) into a `RequestMiddlewareChain`.
singleRequestMiddleware :: forall addedCtx. RequestMiddleware () addedCtx -> RequestMiddlewareChain addedCtx
singleRequestMiddleware mw = RequestMiddlewareChain [ unsafeCoerce mw ]

-- | Append a request middleware to a chain, checking requirements and rejecting duplicate fields.
composeRequestMiddleware
  :: forall prevCtx reqCtx rest addedCtx nextCtx
   . Union reqCtx rest prevCtx
  => Union prevCtx addedCtx nextCtx
  => Nub nextCtx nextCtx
  => RequestMiddlewareChain prevCtx
  -> RequestMiddleware reqCtx addedCtx
  -> RequestMiddlewareChain nextCtx
composeRequestMiddleware (RequestMiddlewareChain mws) mw =
  RequestMiddlewareChain (mws <> [ unsafeCoerce mw ])

-- | Attach per-route server `RequestMiddleware` (`server.middleware`) to a page, layout, or
-- | root route. Safe to call in isomorphic route modules without importing `TanStack.Start.Server`.
withServerMiddleware :: forall ctx. RequestMiddlewareChain ctx -> CompiledRouteSpec -> CompiledRouteSpec
withServerMiddleware chain = withServerMiddleware_ (toRawRequestMiddlewareArray chain)

foreign import withServerMiddleware_ :: Array RawMiddleware -> CompiledRouteSpec -> CompiledRouteSpec

-- | Internal: seed a chain with context already provided by global `Start.purs` middleware.
unsafeSeedMiddlewareChain :: forall ctx. MiddlewareChain ctx
unsafeSeedMiddlewareChain = MiddlewareChain []

-- | Internal: seed a request chain with context already provided by global `Start.purs` middleware.
unsafeSeedRequestMiddlewareChain :: forall ctx. RequestMiddlewareChain ctx
unsafeSeedRequestMiddlewareChain = RequestMiddlewareChain []

toRawMiddlewareArray :: forall ctx. MiddlewareChain ctx -> Array RawMiddleware
toRawMiddlewareArray (MiddlewareChain mws) = mws

toRawRequestMiddlewareArray :: forall ctx. RequestMiddlewareChain ctx -> Array RawMiddleware
toRawRequestMiddlewareArray (RequestMiddlewareChain mws) = mws
