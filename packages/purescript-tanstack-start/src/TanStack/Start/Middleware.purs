-- | Composable, row-typed TanStack Start middleware.
-- |
-- | Middleware context rows are tracked at compile time so handlers and downstream
-- | middleware can only access context fields guaranteed to have been provided.
module TanStack.Start.Middleware
  ( FunctionMiddleware
  , RequestMiddleware
  , MiddlewareChain
  , RawMiddleware
  , NextResult
  , createFunctionMiddleware
  , createRequestMiddleware
  , singleMiddleware
  , composeMiddleware
  , toRawMiddlewareArray
  ) where

import Prelude

import Control.Promise (Promise, fromAff, toAffE)
import Effect (Effect)
import Prim.Row (class Nub, class Union)
import TanStack.Start.ServerM (ServerM, unsafeMkServerM, unsafeRunServerM)
import Unsafe.Coerce (unsafeCoerce)

-- | Opaque continuation result returned by `next`.
foreign import data NextResult :: Type

-- | A server-function middleware requiring `reqCtx` and providing `addedCtx`.
foreign import data FunctionMiddleware :: Row Type -> Row Type -> Type

-- | A request middleware providing `addedCtx`.
foreign import data RequestMiddleware :: Row Type -> Type

-- | A type-checked sequence of middleware whose cumulative provided context is `outCtx`.
newtype MiddlewareChain (outCtx :: Row Type) = MiddlewareChain (Array RawMiddleware)

foreign import data RawMiddleware :: Type

-- | Define a server-function middleware that runs on the server and injects `addedCtx`.
createFunctionMiddleware
  :: forall reqCtx addedCtx
   . { server ::
         { context :: Record reqCtx
         , next :: Record addedCtx -> ServerM NextResult
         }
         -> ServerM NextResult
     }
  -> FunctionMiddleware reqCtx addedCtx
createFunctionMiddleware spec =
  createFunctionMiddleware_
    { server: \{ context, next } ->
        fromAff $ unsafeRunServerM $ spec.server
          { context
          , next: \added -> unsafeMkServerM (toAffE (next added))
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

-- | Define a request middleware that runs for matching HTTP requests and injects `addedCtx`.
createRequestMiddleware
  :: forall addedCtx
   . { server ::
         { context :: {}
         , next :: Record addedCtx -> ServerM NextResult
         }
         -> ServerM NextResult
     }
  -> RequestMiddleware addedCtx
createRequestMiddleware spec =
  createRequestMiddleware_
    { server: \{ context, next } ->
        fromAff $ unsafeRunServerM $ spec.server
          { context
          , next: \added -> unsafeMkServerM (toAffE (next added))
          }
    }

foreign import createRequestMiddleware_
  :: forall addedCtx
   . { server ::
         { context :: {}
         , next :: Record addedCtx -> Effect (Promise NextResult)
         }
         -> Effect (Promise NextResult)
     }
  -> RequestMiddleware addedCtx

-- | Lift a single root middleware (requiring `()`) into a `MiddlewareChain`.
singleMiddleware :: forall addedCtx. FunctionMiddleware () addedCtx -> MiddlewareChain addedCtx
singleMiddleware mw = MiddlewareChain [ unsafeCoerce mw ]

-- | Append a middleware to a chain, statically verifying that all of its required
-- | context fields (`reqCtx`) are present in `prevCtx`, and merging `addedCtx` into `nextCtx`.
composeMiddleware
  :: forall prevCtx reqCtx rest addedCtx merged nextCtx
   . Union reqCtx rest prevCtx
  => Union prevCtx addedCtx merged
  => Nub merged nextCtx
  => MiddlewareChain prevCtx
  -> FunctionMiddleware reqCtx addedCtx
  -> MiddlewareChain nextCtx
composeMiddleware (MiddlewareChain mws) mw =
  MiddlewareChain (mws <> [ unsafeCoerce mw ])

toRawMiddlewareArray :: forall ctx. MiddlewareChain ctx -> Array RawMiddleware
toRawMiddlewareArray (MiddlewareChain mws) = mws
