-- | Type-safe, library-agnostic TanStack Start Server Functions and environment-only helpers.
-- |
-- | Key compile-time guarantees:
-- | 1. Any non-`Unit` input REQUIRES an `InputValidator input` at compile time.
-- | 2. Both `input` and `output` must satisfy `Serializable`.
-- | 3. Handlers run in `ServerM`, statically isolating server-only APIs from client code.
-- | 4. Callers receive `Aff (Either ServerFnError output)` instead of untyped JS rejections.
-- | 5. `vite-plugin-purescript-start` rewrites all `create*` calls into native
-- |    `@tanstack/react-start` AST chains before `@tanstack/start-plugin-core` runs,
-- |    guaranteeing zero server-code leakage into client bundles.
module TanStack.Start.ServerFn
  ( GET(..)
  , POST(..)
  , class IsHttpMethod
  , methodString
  , InputValidator
  , ServerFnError(..)
  , ServerFn
  , createServerFn
  , createValidatedServerFn
  , createServerFnWithMiddleware
  , createValidatedServerFnWithMiddleware
  , callServerFn
  , callServerFnWith
  , UseServerFn
  , useServerFn
  , createServerOnlyFn
  , createClientOnlyFn
  , createIsomorphicFn
  , runValidatorOrThrow
  , runServerMToPromise
  ) where

import Prelude

import Control.Monad.Error.Class (try)
import Control.Promise (Promise, fromAff, toAffE)
import Data.Either (Either(..))
import Data.Function.Uncurried (Fn2, Fn3, Fn4, runFn2, runFn3, runFn4)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Exception (Error)
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Foreign (Foreign)
import React.Basic.Hooks (Hook, unsafeHook)
import TanStack.Router.Serializable (class Serializable)
import TanStack.Start.Middleware (MiddlewareChain, toRawMiddlewareArray)
import TanStack.Start.ServerM (ServerM, unsafeMkServerM, unsafeRunServerM)

data GET = GET
data POST = POST

class IsHttpMethod m where
  methodString :: m -> String

instance IsHttpMethod GET where
  methodString _ = "GET"

instance IsHttpMethod POST where
  methodString _ = "POST"

-- | Library-agnostic input decoder/validator for the network boundary.
-- | Works with `argonaut`, `yoga-json`, `foreign`, or hand-written decoders.
type InputValidator input = Foreign -> Either String input

-- | Explicit error ADT returned by `callServerFn` / `callServerFnWith` / `useServerFn`.
data ServerFnError
  = ValidationError String
  | ServerError String

derive instance Eq ServerFnError

instance Show ServerFnError where
  show = case _ of
    ValidationError msg -> "ValidationError(" <> show msg <> ")"
    ServerError msg -> "ServerError(" <> show msg <> ")"

-- | A compiled TanStack Start RPC server function parameterized by HTTP method,
-- | validated input type, and serializable output type.
foreign import data ServerFn :: Type -> Type -> Type -> Type

-- | Create a zero-input server function. Output must be `Serializable`.
createServerFn
  :: forall method output
   . IsHttpMethod method
  => Serializable output
  => method
  -> { handler :: ServerM output }
  -> ServerFn method Unit output
createServerFn method spec =
  runFn2 runtimeCreateServerFn_ (methodString method) (\_ -> runServerMToPromise spec.handler)

-- | Create a server function accepting validated input.
-- | Impossible to omit `inputValidator` or return non-serializable data.
createValidatedServerFn
  :: forall method input output
   . IsHttpMethod method
  => Serializable input
  => Serializable output
  => method
  -> { inputValidator :: InputValidator input
     , handler :: { data :: input } -> ServerM output
     }
  -> ServerFn method input output
createValidatedServerFn method spec =
  runFn3 runtimeCreateValidatedServerFn_
    (methodString method)
    (runValidatorOrThrow spec.inputValidator)
    (\ctx -> runServerMToPromise (spec.handler ctx))

-- | Create a zero-input server function with typed middleware context.
createServerFnWithMiddleware
  :: forall method ctx output
   . IsHttpMethod method
  => Serializable output
  => method
  -> { middleware :: MiddlewareChain ctx
     , handler :: { context :: Record ctx } -> ServerM output
     }
  -> ServerFn method Unit output
createServerFnWithMiddleware method spec =
  runFn3 runtimeCreateServerFnWithMiddleware_
    (methodString method)
    (toRawMiddlewareArray spec.middleware)
    (\ctx -> runServerMToPromise (spec.handler ctx))

-- | Create a validated server function with typed middleware context.
createValidatedServerFnWithMiddleware
  :: forall method ctx input output
   . IsHttpMethod method
  => Serializable input
  => Serializable output
  => method
  -> { middleware :: MiddlewareChain ctx
     , inputValidator :: InputValidator input
     , handler :: { data :: input, context :: Record ctx } -> ServerM output
     }
  -> ServerFn method input output
createValidatedServerFnWithMiddleware method spec =
  runFn4 runtimeCreateValidatedServerFnWithMiddleware_
    (methodString method)
    (toRawMiddlewareArray spec.middleware)
    (runValidatorOrThrow spec.inputValidator)
    (\ctx -> runServerMToPromise (spec.handler ctx))

-- | Invoke a zero-input server function safely, returning `Either ServerFnError output`.
callServerFn
  :: forall method output
   . ServerFn method Unit output
  -> Aff (Either ServerFnError output)
callServerFn fn = do
  res <- try (toAffE (runEffectFn1 invokeServerFn_ fn))
  pure case res of
    Right out -> Right out
    Left err -> Left (runFn3 classifyError_ ValidationError ServerError err)

-- | Invoke a validated server function with typed input.
callServerFnWith
  :: forall method input output
   . ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFnWith fn input = do
  res <- try (toAffE (runEffectFn2 invokeServerFnWith_ fn input))
  pure case res of
    Right out -> Right out
    Left err -> Left (runFn3 classifyError_ ValidationError ServerError err)

foreign import data UseServerFn :: Type -> Type

-- | React hook binding a `ServerFn` to TanStack Router's redirect/notFound handling.
useServerFn
  :: forall method input output
   . ServerFn method input output
  -> Hook UseServerFn (input -> Aff (Either ServerFnError output))
useServerFn fn = unsafeHook do
  bound <- runEffectFn1 useServerFn_ fn
  pure (callServerFnWith bound)

-- | Mark a function as strictly server-only (stripped from client bundles by Vite plugin).
createServerOnlyFn :: forall a b. (a -> ServerM b) -> (a -> ServerM b)
createServerOnlyFn fn =
  let
    wrapped = runtimeCreateServerOnlyFn_ (\a -> runServerMToPromise (fn a))
  in
    \a -> unsafeMkServerM (toAffE (runEffectFn1 wrapped a))

-- | Mark a function as strictly client-only (stripped from server bundles by Vite plugin).
createClientOnlyFn :: forall a b. (a -> Effect b) -> (a -> Effect b)
createClientOnlyFn fn =
  let
    wrapped = runtimeCreateClientOnlyFn_ fn
  in
    \a -> runEffectFn1 wrapped a

-- | Define an isomorphic function with separate server and client implementations
-- | (each bundle receives only its own branch).
createIsomorphicFn :: forall a b. { server :: a -> b, client :: a -> b } -> (a -> b)
createIsomorphicFn spec = runFn2 runtimeCreateIsomorphicFn_ spec.server spec.client

-- | Helper used by transformed `inputValidator` calls to convert `Either String a` into validated `a`.
runValidatorOrThrow :: forall input. InputValidator input -> Foreign -> input
runValidatorOrThrow validator raw = case validator raw of
  Right ok -> ok
  Left msg -> throwValidationError_ msg

-- | Helper used by transformed `handler` calls to convert `ServerM a` into `Effect (Promise a)`.
runServerMToPromise :: forall a. ServerM a -> Effect (Promise a)
runServerMToPromise = fromAff <<< unsafeRunServerM

foreign import invokeServerFn_ :: forall m o. EffectFn1 (ServerFn m Unit o) (Promise o)
foreign import invokeServerFnWith_ :: forall m i o. EffectFn2 (ServerFn m i o) i (Promise o)
foreign import useServerFn_ :: forall m i o. EffectFn1 (ServerFn m i o) (ServerFn m i o)

foreign import runtimeCreateServerFn_
  :: forall m o
   . Fn2 String (Foreign -> Effect (Promise o)) (ServerFn m Unit o)

foreign import runtimeCreateValidatedServerFn_
  :: forall m i o
   . Fn3 String (Foreign -> i) ({ data :: i } -> Effect (Promise o)) (ServerFn m i o)

foreign import runtimeCreateServerFnWithMiddleware_
  :: forall m ctx mw o
   . Fn3 String (Array mw) ({ context :: Record ctx } -> Effect (Promise o)) (ServerFn m Unit o)

foreign import runtimeCreateValidatedServerFnWithMiddleware_
  :: forall m ctx mw i o
   . Fn4 String (Array mw) (Foreign -> i) ({ data :: i, context :: Record ctx } -> Effect (Promise o)) (ServerFn m i o)

foreign import runtimeCreateServerOnlyFn_
  :: forall a b. (a -> Effect (Promise b)) -> EffectFn1 a (Promise b)

foreign import runtimeCreateClientOnlyFn_
  :: forall a b. (a -> Effect b) -> EffectFn1 a b

foreign import runtimeCreateIsomorphicFn_
  :: forall a b. Fn2 (a -> b) (a -> b) (a -> b)

foreign import throwValidationError_ :: forall a. String -> a
foreign import classifyError_
  :: Fn3 (String -> ServerFnError) (String -> ServerFnError) Error ServerFnError
