-- | Server functions, and functions that only run on the server or only in the browser.
-- |
-- | The Vite plugin turns each `create*` call into the TanStack Start function of the same
-- | name, and stops the build at a call that it can't rewrite.
-- purs-backend-es must not inline these: an inlined call would leave server code in the
-- client bundle.
-- @inline export createServerFn never
-- @inline export createFormServerFn never
-- @inline export createServerOnlyFn never
-- @inline export createClientOnlyFn never
-- @inline export createIsomorphicFn never
module TanStack.Start.ServerFn
  ( GET(..)
  , POST(..)
  , class IsHttpMethod
  , InputValidator
  , FormValidator
  , ServerFnError(..)
  , serverFnToRouteOutcome
  , ServerFn
  , class ServerFnOptions
  , createServerFn
  , createFormServerFn
  , class ServerFnInput
  , encodeInput
  , callServerFn
  , callServerFnWithSignal
  , UseServerFn
  , useServerFn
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
import Data.Function.Uncurried (Fn5, runFn5)
import Data.Nullable (Nullable, notNull, null)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Exception (Error)
import Effect.Uncurried (EffectFn1, EffectFn3, runEffectFn1, runEffectFn3)
import Foreign (Foreign, unsafeToForeign)
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import Prim.TypeError (class Fail, Text)
import React.Basic.Hooks (Hook, unsafeHook)
import TanStack.Router.ClientM (ClientM)
import TanStack.Router.Route (AbortSignal, RouteOutcome(..), rawRedirect)
import TanStack.Router.Serializable (class Wire, WireValue, fromWire, toWire)
import TanStack.Start.Middleware (MiddlewareChain, notRewritten)
import TanStack.Start.ServerM (ServerM, hideErrors, unsafeRunServerM)
import Web.XHR.FormData (FormData)

data GET = GET
data POST = POST

class IsHttpMethod :: Type -> Constraint
class IsHttpMethod method

instance IsHttpMethod GET
instance IsHttpMethod POST

-- | Checks the input of a server function, for example `safeFromWire`. The input can be
-- | anything, because anyone can send a request.
type InputValidator input = Foreign -> Either String input

-- | Checks the fields of a form.
type FormValidator input = FormData -> Either String input

-- | Why a call to a server function gave no output.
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

-- | The optional fields of `createServerFn`. Without `inputValidator` the input is `Unit`, and
-- | without `middleware` the context is empty.
class ServerFnOptions :: RowList Type -> Type -> Row Type -> Constraint
class ServerFnOptions options input ctx | options -> input ctx

instance ServerFnOptions Nil Unit ()
else instance ServerFnOptions (Cons "inputValidator" (Foreign -> Either String input) Nil) input ()
else instance ServerFnOptions (Cons "middleware" (MiddlewareChain ctx) Nil) Unit ctx
else instance ServerFnOptions (Cons "inputValidator" (Foreign -> Either String input) (Cons "middleware" (MiddlewareChain ctx) Nil)) input ctx
else instance
  Fail (Text "The optional fields of a server function are `inputValidator :: InputValidator input` and `middleware :: MiddlewareChain ctx`.") =>
  ServerFnOptions options input ctx

-- | Create a server function. Assign it directly to a top-level value.
-- |
-- | ```purescript
-- | getPost :: ServerFn GET { id :: Int } (Maybe Post)
-- | getPost = createServerFn GET
-- |   { inputValidator: safeFromWire
-- |   , handler: \{ data: input } -> findPost input.id
-- |   }
-- | ```
-- |
-- | `inputValidator` and `middleware` are optional. Browsers can repeat or preload a `GET`, so
-- | use `POST` for a function that changes something.
createServerFn
  :: forall method options list input ctx output
   . IsHttpMethod method
  => RowToList options list
  => ServerFnOptions list input ctx
  => Wire output
  => method
  -> { handler :: { data :: input, context :: Record ctx } -> ServerM output | options }
  -> ServerFn method input output
createServerFn _ _ = notRewritten "createServerFn"

-- | Create a server function that receives a form. It is always a `POST`. `middleware` is
-- | optional.
createFormServerFn
  :: forall options list input ctx output
   . RowToList options list
  => ServerFnOptions list Unit ctx
  => Wire output
  => { formValidator :: FormValidator input
     , handler :: { data :: input, context :: Record ctx } -> ServerM output
     | options
     }
  -> ServerFn POST FormData output
createFormServerFn _ = notRewritten "createFormServerFn"

-- | What a server function can receive: a form, or a value with a `Wire` instance.
class ServerFnInput input where
  encodeInput :: input -> Foreign

instance ServerFnInput FormData where
  encodeInput = unsafeToForeign
else instance Wire input => ServerFnInput input where
  encodeInput = unsafeToForeign <<< toWire

-- | Call a server function. Pass `unit` if it takes no input.
callServerFn
  :: forall method input output
   . ServerFnInput input
  => Wire output
  => ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFn = callServerFn_ null

-- | Call a server function, and cancel the request when the signal aborts. Loaders and
-- | `beforeLoad` get a `signal` that aborts when the user goes somewhere else.
callServerFnWithSignal
  :: forall method input output
   . ServerFnInput input
  => Wire output
  => AbortSignal
  -> ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFnWithSignal signal = callServerFn_ (notNull signal)

callServerFn_
  :: forall method input output
   . ServerFnInput input
  => Wire output
  => Nullable AbortSignal
  -> ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFn_ signal fn input = do
  result <- try (toAffE (runEffectFn3 invokeServerFn_ fn (encodeInput input) signal))
  pure case result of
    Right output -> Right (fromWire output)
    Left err -> Left (runFn5 classifyError_ ValidationError ServerError RedirectError NotFoundError err)

foreign import data UseServerFn :: Type -> Type

-- | `callServerFn` for components. It also follows a redirect from the server function.
useServerFn
  :: forall method input output
   . ServerFnInput input
  => Wire output
  => ServerFn method input output
  -> Hook UseServerFn (input -> Aff (Either ServerFnError output))
useServerFn fn = unsafeHook (callServerFn <$> runEffectFn1 useServerFnSafe_ fn)

-- | A function that only runs on the server. Its body is not in the client bundle.
createServerOnlyFn :: forall a b. (a -> ServerM b) -> (a -> ServerM b)
createServerOnlyFn _ = notRewritten "createServerOnlyFn"

-- | A function that only runs in the browser. Its body is not in the server bundle.
createClientOnlyFn :: forall a b. (a -> ClientM b) -> (a -> ClientM b)
createClientOnlyFn _ = notRewritten "createClientOnlyFn"

-- | A function with one body for the server and one for the browser.
createIsomorphicFn :: forall a b. { server :: a -> ServerM b, client :: a -> ClientM b } -> (a -> Aff b)
createIsomorphicFn _ = notRewritten "createIsomorphicFn"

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

foreign import invokeServerFn_ :: forall m i o. EffectFn3 (ServerFn m i o) Foreign (Nullable AbortSignal) (Promise WireValue)
foreign import useServerFnSafe_ :: forall m i o. EffectFn1 (ServerFn m i o) (ServerFn m i o)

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
