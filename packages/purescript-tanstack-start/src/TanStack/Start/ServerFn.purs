-- | Type-safe, library-agnostic TanStack Start Server Functions and environment helpers.
-- |
-- | Compile-time & build-time safety invariants:
-- | 1. Any non-`Unit` input REQUIRES an `InputValidator input` (or `FormValidator input`) at compile time.
-- | 2. `createFormServerFn*` is statically locked to `POST` (`FormData` on `GET` is a compile error).
-- | 3. Both `input` and `output` require `Wire` (minification-safe lossless ADTs + O(1) identity fast path).
-- | 4. Redirects & `notFound()` thrown/resolved by server functions or middleware are NEVER
-- |    swallowed into `ServerError` or passed as `undefined` to `fromWire`: callers receive
-- |    explicit `RedirectError` / `NotFoundError` (and `useServerFn*` navigates safely).
-- | 5. `vite-plugin-purescript-start` rewrites all `create*` calls into native
-- |    `@tanstack/react-start` AST chains and fails loudly on any non-rewriteable reference.
-- purs-backend-es must not inline these: the Vite plugin rewrites calls to them, and an
-- inlined call would leave server code in the client bundle.
-- @inline export createServerFn never
-- @inline export createValidatedServerFn never
-- @inline export createServerFnWithMiddleware never
-- @inline export createValidatedServerFnWithMiddleware never
-- @inline export createFormServerFn never
-- @inline export createFormServerFnWithMiddleware never
-- @inline export createServerOnlyFn never
-- @inline export createClientOnlyFn never
-- @inline export createIsomorphicFn never
module TanStack.Start.ServerFn
  ( GET(..)
  , POST(..)
  , class IsHttpMethod
  , methodString
  , InputValidator
  , FormValidator
  , ServerFnError(..)
  , serverFnToRouteOutcome
  , ServerFn
  , createServerFn
  , createValidatedServerFn
  , createServerFnWithMiddleware
  , createValidatedServerFnWithMiddleware
  , createFormServerFn
  , createFormServerFnWithMiddleware
  , callServerFn
  , callServerFnWith
  , callFormServerFn
  , callServerFnAbortable
  , callServerFnWithAbortable
  , callFormServerFnAbortable
  , UseServerFn
  , useServerFn0
  , useServerFn
  , useFormServerFn
  , createServerOnlyFn
  , createClientOnlyFn
  , createIsomorphicFn
  , runValidatorOrThrow
  , runFormValidatorOrThrow
  , runServerMToWirePromise
  , runServerMToPromise
  ) where

import Prelude

import Control.Monad.Error.Class (try)
import Control.Promise (Promise, fromAff, toAffE)
import Data.Either (Either(..))
import Data.Function.Uncurried (Fn2, Fn3, Fn4, Fn5, runFn2, runFn3, runFn4, runFn5)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Exception (Error)
import Effect.Uncurried (EffectFn1, EffectFn2, EffectFn3, runEffectFn1, runEffectFn2, runEffectFn3)
import Foreign (Foreign)
import React.Basic.Hooks (Hook, unsafeHook)
import TanStack.Router.ClientM (ClientM, mkClientM)
import TanStack.Router.Route (AbortSignal, RouteOutcome(..), rawRedirect)
import TanStack.Router.Serializable (class Wire, WireValue, fromWire, toWire)
import TanStack.Start.Middleware (MiddlewareChain, toRawMiddlewareArray)
import TanStack.Start.ServerM (ServerM, hideErrors, unsafeMkServerM, unsafeRunServerM)
import Web.XHR.FormData (FormData)

data GET = GET
data POST = POST

class IsHttpMethod m where
  methodString :: m -> String

instance IsHttpMethod GET where
  methodString _ = "GET"

instance IsHttpMethod POST where
  methodString _ = "POST"

-- | Library-agnostic JSON/Wire input decoder/validator for the network boundary.
type InputValidator input = Foreign -> Either String input

-- | Library-agnostic `FormData` validator for POST-only form server functions.
type FormValidator input = FormData -> Either String input

-- | Explicit outcome error ADT returned by `callServerFn*` / `useServerFn*`.
-- | Preserves TanStack Router `redirect` and `notFound` signals losslessly so they
-- | are never misclassified as `ServerError` or passed as `undefined` to `fromWire`.
data ServerFnError
  = ValidationError String
  | ServerError String
  | RedirectError Foreign
  | NotFoundError

instance Show ServerFnError where
  show = case _ of
    ValidationError msg -> "ValidationError(" <> show msg <> ")"
    ServerError msg -> "ServerError(" <> show msg <> ")"
    RedirectError _ -> "RedirectError"
    NotFoundError -> "NotFoundError"

-- | Convert a `ServerFn` result into a `RouteOutcome` inside route loaders / `beforeLoad`,
-- | propagating `RedirectError` and `NotFoundError` directly to TanStack Router while leaving
-- | validation/server errors explicit for caller handling.
serverFnToRouteOutcome :: forall a. Either ServerFnError a -> Either ServerFnError (RouteOutcome a)
serverFnToRouteOutcome = case _ of
  Right a -> Right (Ok a)
  Left (RedirectError raw) -> Right (Redirect (rawRedirect raw))
  Left NotFoundError -> Right NotFound
  Left other -> Left other

-- | Compiled TanStack Start RPC server function parameterized by HTTP method,
-- | validated input type, and wire-encoded output type.
foreign import data ServerFn :: Type -> Type -> Type -> Type

-- | Create a zero-input server function. Output is automatically encoded via `Wire`.
createServerFn
  :: forall method output
   . IsHttpMethod method
  => Wire output
  => method
  -> { handler :: ServerM output }
  -> ServerFn method Unit output
createServerFn method spec =
  runFn2 runtimeCreateServerFn_ (methodString method) (\_ -> runServerMToWirePromise spec.handler)

-- | Create a server function accepting validated input.
createValidatedServerFn
  :: forall method input output
   . IsHttpMethod method
  => Wire input
  => Wire output
  => method
  -> { inputValidator :: InputValidator input
     , handler :: { data :: input } -> ServerM output
     }
  -> ServerFn method input output
createValidatedServerFn method spec =
  runFn3 runtimeCreateValidatedServerFn_
    (methodString method)
    (runValidatorOrThrow spec.inputValidator)
    (\ctx -> runServerMToWirePromise (spec.handler ctx))

-- | Create a zero-input server function with typed middleware context.
createServerFnWithMiddleware
  :: forall method ctx output
   . IsHttpMethod method
  => Wire output
  => method
  -> { middleware :: MiddlewareChain ctx
     , handler :: { context :: Record ctx } -> ServerM output
     }
  -> ServerFn method Unit output
createServerFnWithMiddleware method spec =
  runFn3 runtimeCreateServerFnWithMiddleware_
    (methodString method)
    (toRawMiddlewareArray spec.middleware)
    (\ctx -> runServerMToWirePromise (spec.handler ctx))

-- | Create a validated server function with typed middleware context.
createValidatedServerFnWithMiddleware
  :: forall method ctx input output
   . IsHttpMethod method
  => Wire input
  => Wire output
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
    (\ctx -> runServerMToWirePromise (spec.handler ctx))

-- | Create a `FormData` server function statically locked to `POST`.
-- | TanStack Start rejects `FormData` on `GET` at runtime; this type makes it a compile error.
createFormServerFn
  :: forall input output
   . Wire output
  => { formValidator :: FormValidator input
     , handler :: { data :: input } -> ServerM output
     }
  -> ServerFn POST FormData output
createFormServerFn spec =
  runFn3 runtimeCreateValidatedServerFn_
    "POST"
    (runFormValidatorOrThrow spec.formValidator)
    (\ctx -> runServerMToWirePromise (spec.handler ctx))

-- | Create a `FormData` server function with typed middleware context, statically locked to `POST`.
createFormServerFnWithMiddleware
  :: forall ctx input output
   . Wire output
  => { middleware :: MiddlewareChain ctx
     , formValidator :: FormValidator input
     , handler :: { data :: input, context :: Record ctx } -> ServerM output
     }
  -> ServerFn POST FormData output
createFormServerFnWithMiddleware spec =
  runFn4 runtimeCreateValidatedServerFnWithMiddleware_
    "POST"
    (toRawMiddlewareArray spec.middleware)
    (runFormValidatorOrThrow spec.formValidator)
    (\ctx -> runServerMToWirePromise (spec.handler ctx))

handleInvocation :: forall output. Wire output => Aff WireValue -> Aff (Either ServerFnError output)
handleInvocation action = do
  res <- try action
  pure case res of
    Right wireOut -> Right (fromWire wireOut)
    Left err -> Left (runFn5 classifyError_ ValidationError ServerError RedirectError NotFoundError err)

-- | Invoke a zero-input server function safely, decoding `WireValue` into `output`.
callServerFn
  :: forall method output
   . Wire output
  => ServerFn method Unit output
  -> Aff (Either ServerFnError output)
callServerFn fn = handleInvocation (toAffE (runEffectFn1 invokeServerFn_ fn))

-- | Invoke a validated server function with typed input, decoding `WireValue` into `output`.
callServerFnWith
  :: forall method input output
   . Wire input
  => Wire output
  => ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFnWith fn input =
  handleInvocation (toAffE (runEffectFn2 invokeServerFnWith_ fn (toWire input)))

-- | Invoke a POST-only `FormData` server function safely (passes `FormData` directly, no Wire mangling).
callFormServerFn
  :: forall output
   . Wire output
  => ServerFn POST FormData output
  -> FormData
  -> Aff (Either ServerFnError output)
callFormServerFn fn fd =
  handleInvocation (toAffE (runEffectFn2 invokeFormServerFn_ fn fd))

-- | Invoke a zero-input server function with an `AbortSignal` for request cancellation.
callServerFnAbortable
  :: forall method output
   . Wire output
  => AbortSignal
  -> ServerFn method Unit output
  -> Aff (Either ServerFnError output)
callServerFnAbortable signal fn =
  handleInvocation (toAffE (runEffectFn2 invokeServerFnAbortable_ fn signal))

-- | Invoke a validated server function with typed input and an `AbortSignal`.
callServerFnWithAbortable
  :: forall method input output
   . Wire input
  => Wire output
  => AbortSignal
  -> ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFnWithAbortable signal fn input =
  handleInvocation (toAffE (runEffectFn3 invokeServerFnWithAbortable_ fn (toWire input) signal))

-- | Invoke a POST-only `FormData` server function with an `AbortSignal`.
callFormServerFnAbortable
  :: forall output
   . Wire output
  => AbortSignal
  -> ServerFn POST FormData output
  -> FormData
  -> Aff (Either ServerFnError output)
callFormServerFnAbortable signal fn fd =
  handleInvocation (toAffE (runEffectFn3 invokeFormServerFnAbortable_ fn fd signal))

foreign import data UseServerFn :: Type -> Type

-- | React hook binding a zero-input `ServerFn` to TanStack Router's redirect handling
-- | without ever passing `undefined` into `fromWire` on redirects.
useServerFn0
  :: forall method output
   . Wire output
  => ServerFn method Unit output
  -> Hook UseServerFn (Aff (Either ServerFnError output))
useServerFn0 fn = unsafeHook do
  bound <- runEffectFn1 useServerFnSafe_ fn
  pure (callServerFn bound)

-- | React hook binding a validated-input `ServerFn` to TanStack Router's redirect handling.
useServerFn
  :: forall method input output
   . Wire input
  => Wire output
  => ServerFn method input output
  -> Hook UseServerFn (input -> Aff (Either ServerFnError output))
useServerFn fn = unsafeHook do
  bound <- runEffectFn1 useServerFnSafe_ fn
  pure (callServerFnWith bound)

-- | React hook binding a POST-only `FormData` `ServerFn` to TanStack Router's redirect handling.
useFormServerFn
  :: forall output
   . Wire output
  => ServerFn POST FormData output
  -> Hook UseServerFn (FormData -> Aff (Either ServerFnError output))
useFormServerFn fn = unsafeHook do
  bound <- runEffectFn1 useServerFnSafe_ fn
  pure (callFormServerFn bound)

-- | Mark a function as strictly server-only (stripped from client bundles by Vite plugin).
createServerOnlyFn :: forall a b. (a -> ServerM b) -> (a -> ServerM b)
createServerOnlyFn fn =
  let
    wrapped = runtimeCreateServerOnlyFn_ (\a -> runServerMToPromise (fn a))
  in
    \a -> unsafeMkServerM (toAffE (runEffectFn1 wrapped a))

-- | Mark a function as strictly client-only (stripped from server bundles by Vite plugin).
-- | Returns `ClientM` so it cannot be accidentally executed inside `ServerM`.
createClientOnlyFn :: forall a b. (a -> ClientM b) -> (a -> ClientM b)
createClientOnlyFn fn =
  let
    wrapped = runtimeCreateClientOnlyFn_ fn
  in
    \a -> mkClientM (runEffectFn1 wrapped a)

-- | A function with one body for the server and one for the browser.
createIsomorphicFn :: forall a b. { server :: a -> ServerM b, client :: a -> ClientM b } -> (a -> Aff b)
createIsomorphicFn spec =
  let
    wrapped = runFn2 runtimeCreateIsomorphicFn_ (\a -> runServerMToPromise (spec.server a)) spec.client
  in
    \a -> toAffE (runEffectFn1 wrapped a)

-- | Internal bridge helper used by transformed `inputValidator` calls.
runValidatorOrThrow :: forall input. InputValidator input -> Foreign -> input
runValidatorOrThrow validator raw = case validator raw of
  Right ok -> ok
  Left msg -> throwValidationError_ msg

-- | Internal bridge helper used by transformed `formValidator` calls (verifies `FormData` instance).
runFormValidatorOrThrow :: forall input. FormValidator input -> Foreign -> input
runFormValidatorOrThrow validator raw =
  case checkFormData_ Left Right raw of
    Left msg -> throwValidationError_ msg
    Right fd -> case validator fd of
      Right ok -> ok
      Left msg -> throwValidationError_ msg

-- | Internal bridge helper encoding a `ServerM output` result via `Wire` into a `Promise WireValue`.
runServerMToWirePromise :: forall a. Wire a => ServerM a -> Effect (Promise WireValue)
runServerMToWirePromise m = hideErrors <$> fromAff (map toWire (unsafeRunServerM m))

-- | Internal bridge helper converting a `ServerM a` into `Effect (Promise a)`.
runServerMToPromise :: forall a. ServerM a -> Effect (Promise a)
runServerMToPromise = fromAff <<< unsafeRunServerM

foreign import invokeServerFn_ :: forall m o. EffectFn1 (ServerFn m Unit o) (Promise WireValue)
foreign import invokeServerFnWith_ :: forall m i o. EffectFn2 (ServerFn m i o) WireValue (Promise WireValue)
foreign import invokeFormServerFn_ :: forall o. EffectFn2 (ServerFn POST FormData o) FormData (Promise WireValue)
foreign import invokeServerFnAbortable_ :: forall m o. EffectFn2 (ServerFn m Unit o) AbortSignal (Promise WireValue)
foreign import invokeServerFnWithAbortable_ :: forall m i o. EffectFn3 (ServerFn m i o) WireValue AbortSignal (Promise WireValue)
foreign import invokeFormServerFnAbortable_ :: forall o. EffectFn3 (ServerFn POST FormData o) FormData AbortSignal (Promise WireValue)
foreign import useServerFnSafe_ :: forall m i o. EffectFn1 (ServerFn m i o) (ServerFn m i o)

foreign import runtimeCreateServerFn_
  :: forall m o
   . Fn2 String (Foreign -> Effect (Promise WireValue)) (ServerFn m Unit o)

foreign import runtimeCreateValidatedServerFn_
  :: forall m rawIn i o
   . Fn3 String (Foreign -> i) ({ data :: i } -> Effect (Promise WireValue)) (ServerFn m rawIn o)

foreign import runtimeCreateServerFnWithMiddleware_
  :: forall m ctx mw o
   . Fn3 String (Array mw) ({ context :: Record ctx } -> Effect (Promise WireValue)) (ServerFn m Unit o)

foreign import runtimeCreateValidatedServerFnWithMiddleware_
  :: forall m ctx mw rawIn i o
   . Fn4 String (Array mw) (Foreign -> i) ({ data :: i, context :: Record ctx } -> Effect (Promise WireValue)) (ServerFn m rawIn o)

foreign import runtimeCreateServerOnlyFn_
  :: forall a b. (a -> Effect (Promise b)) -> EffectFn1 a (Promise b)

foreign import runtimeCreateClientOnlyFn_
  :: forall a b. (a -> ClientM b) -> EffectFn1 a b

foreign import runtimeCreateIsomorphicFn_
  :: forall a b. Fn2 (a -> Effect (Promise b)) (a -> ClientM b) (EffectFn1 a (Promise b))

foreign import checkFormData_
  :: (String -> Either String FormData)
  -> (FormData -> Either String FormData)
  -> Foreign
  -> Either String FormData

foreign import throwValidationError_ :: forall a. String -> a
foreign import classifyError_
  :: Fn5
       (String -> ServerFnError)
       (String -> ServerFnError)
       (Foreign -> ServerFnError)
       ServerFnError
       Error
       ServerFnError
