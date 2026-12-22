-- | Composable, row-typed TanStack Start function & request middleware with
-- | exhaustive `MiddlewareOutcome` short-circuiting.
-- |
-- | Static safety guarantees:
-- | - Context rows are checked at compile time (`composeMiddleware` / `composeRequestMiddleware`):
-- |   downstream middleware & handlers can only read context guaranteed by upstream middleware.
-- | - Because `NextResult` is opaque, middleware can NEVER forget to call `next` or return
-- |   `undefined` (eliminating TanStack's runtime "User middleware returned undefined" error).
-- | - Auth/rate-limit middleware can short-circuit cleanly with `ShortCircuitRedirect`,
-- |   `ShortCircuitNotFound`, or `ShortCircuitResponse`.
-- purs-backend-es must not inline these: the Vite plugin rewrites calls to them, and an
-- inlined call would leave server code in the client bundle.
-- @inline export createFunctionMiddleware never
-- @inline export createRequestMiddleware never
module TanStack.Start.Middleware
  ( FunctionMiddleware
  , RequestMiddleware
  , MiddlewareChain
  , RequestMiddlewareChain
  , RawMiddleware
  , NextResult
  , MiddlewareOutcome(..)
  , continue
  , createFunctionMiddleware
  , createRequestMiddleware
  , singleMiddleware
  , composeMiddleware
  , singleRequestMiddleware
  , composeRequestMiddleware
  , toRawMiddlewareArray
  , toRawRequestMiddlewareArray
  , runMiddlewareOutcome
  , awaitNext
  , runMiddlewareServer
  ) where

import Prelude

import Control.Promise (Promise, fromAff, toAff')
import Effect (Effect)
import Effect.Class (liftEffect)
import Effect.Exception (Error)
import Foreign (Foreign)
import Prim.Row (class Nub, class Union)
import TanStack.Router.Route (RedirectTarget)
import TanStack.Start.Http (ApiResponse, WebResponse, toWebResponse)
import TanStack.Start.ServerM (ServerM, hideErrors, throwServerNotFound, throwServerRedirect, unsafeMkServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)

-- | Opaque continuation result returned exclusively by calling `next`.
foreign import data NextResult :: Type

-- | Exhaustive outcome of a server middleware step.
-- | Forces every code path to either continue via `next` or explicitly short-circuit.
data MiddlewareOutcome
  = Continue NextResult
  | ShortCircuitRedirect RedirectTarget
  | ShortCircuitNotFound
  | ShortCircuitResponse ApiResponse

-- | Convenience helper to continue the middleware chain after calling `next`.
continue :: ServerM NextResult -> ServerM MiddlewareOutcome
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
runMiddlewareOutcome :: MiddlewareOutcome -> ServerM NextResult
runMiddlewareOutcome = case _ of
  Continue res -> pure res
  ShortCircuitRedirect target -> throwServerRedirect target
  ShortCircuitNotFound -> throwServerNotFound
  ShortCircuitResponse apiRes -> pure (responseAsNextResult_ (toWebResponse apiRes))

-- | TanStack rejects next() with the original redirect Response or notFound
-- | object. Preserve it across Aff so the outer router can recognize it.
awaitNext :: Effect (Promise NextResult) -> ServerM NextResult
awaitNext next = unsafeMkServerM (liftEffect next >>= toAff' nextError_)

-- | Internal bridge helper used by `vite-plugin-purescript-start` transformed middleware.
runMiddlewareServer :: ServerM MiddlewareOutcome -> Effect (Promise NextResult)
runMiddlewareServer m = hideErrors <<< restoreNextError_ <$> fromAff (unsafeRunServerM (m >>= runMiddlewareOutcome))

foreign import nextError_ :: Foreign -> Error
foreign import restoreNextError_ :: Promise NextResult -> Promise NextResult

foreign import responseAsNextResult_ :: WebResponse -> NextResult

-- | Define a server-function middleware that runs on the server and injects `addedCtx`.
createFunctionMiddleware
  :: forall reqCtx addedCtx
   . { server ::
         { context :: Record reqCtx
         , next :: Record addedCtx -> ServerM NextResult
         }
         -> ServerM MiddlewareOutcome
     }
  -> FunctionMiddleware reqCtx addedCtx
createFunctionMiddleware spec =
  createFunctionMiddleware_
    { server: \{ context, next } ->
        runMiddlewareServer $ spec.server
          { context
          , next: \added -> awaitNext (next added)
          }
    }

foreign import createFunctionMiddleware_
  :: forall reqCtx addedCtx
   . { server ::
         { context :: Record reqCtx
         , next :: Record addedCtx -> Effect (Promise NextResult)
         }
         -> Effect (Promise NextResult)
     }
  -> FunctionMiddleware reqCtx addedCtx

-- | Define a request middleware that runs for HTTP requests (global `Start.purs` or
-- | per-route API middleware) and injects `addedCtx`.
createRequestMiddleware
  :: forall reqCtx addedCtx
   . { server ::
         { context :: Record reqCtx
         , next :: Record addedCtx -> ServerM NextResult
         }
         -> ServerM MiddlewareOutcome
     }
  -> RequestMiddleware reqCtx addedCtx
createRequestMiddleware spec =
  createRequestMiddleware_
    { server: \{ context, next } ->
        runMiddlewareServer $ spec.server
          { context
          , next: \added -> awaitNext (next added)
          }
    }

foreign import createRequestMiddleware_
  :: forall reqCtx addedCtx
   . { server ::
         { context :: Record reqCtx
         , next :: Record addedCtx -> Effect (Promise NextResult)
         }
         -> Effect (Promise NextResult)
     }
  -> RequestMiddleware reqCtx addedCtx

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

toRawMiddlewareArray :: forall ctx. MiddlewareChain ctx -> Array RawMiddleware
toRawMiddlewareArray (MiddlewareChain mws) = mws

toRawRequestMiddlewareArray :: forall ctx. RequestMiddlewareChain ctx -> Array RawMiddleware
toRawRequestMiddlewareArray (RequestMiddlewareChain mws) = mws
