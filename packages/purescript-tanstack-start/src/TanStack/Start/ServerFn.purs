-- | Server functions, and functions that only run on the server or only in the browser.
-- |
-- | The Vite plugin turns each `create*` call into the TanStack Start function of the same
-- | name, and stops the build at a call that it can't rewrite.
-- purs-backend-es must not inline these: an inlined call would leave server code in the
-- client bundle.
-- @inline export createServerFn never
-- @inline export createFormServerFn never
-- @inline export createRawServerFn never
-- @inline export createPublicGetFn never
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
  , RawServerFn
  , serverFnUrl
  , rawServerFnUrl
  , class ServerFnOptions
  , class FormServerFnOptions
  , class PublicGetFnOptions
  , createServerFn
  , createFormServerFn
  , createRawServerFn
  , createPublicGetFn
  , class ServerFnInput
  , encodeInput
  , CallServerFnOptions
  , callServerFn
  , callServerFnWith
  , callServerFnWithSignal
  , callRawServerFn
  , callRawServerFnWith
  , UseServerFn
  , useServerFn
  , useServerFnWith
  , useRawServerFn
  , useRawServerFnWith
  , createServerOnlyFn
  , createClientOnlyFn
  , createIsomorphicFn
  , runValidatorOrThrow
  , runFormValidatorOrThrow
  , runServerMToWirePromise
  , runServerMToWebResponse
  , runServerMToPromise
  , runClientAffMToPromise
  ) where

import Prelude

import Control.Monad.Error.Class (try)
import Control.Promise (Promise)
import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe)
import Data.String as String
import Data.Tuple (Tuple)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Effect.Exception (Error)
import Effect.Uncurried (EffectFn1, EffectFn2, EffectFn3, runEffectFn1, runEffectFn2, runEffectFn3)
import Foreign (Foreign, unsafeToForeign)
import Foreign.Object (Object)
import Prim.Row (class Union)
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import Prim.TypeError (class Fail, Text)
import React.Basic.Hooks (Hook, unsafeHook)
import TanStack.Router.ClientM (ClientAffM, ClientM, unsafeRunClientAffM)
import TanStack.Router.Promise (fromAff, toAffE)
import TanStack.Router.Route (AbortSignal, RouteOutcome(..), rawRedirect)
import TanStack.Router.Serializable (class Wire, WireValue, fromWire, toWire)
import TanStack.Start.FormData (FormSnapshot, snapshotFormData)
import TanStack.Start.Http (ApiResponse, WebResponse, toWebResponse)
import TanStack.Start.Middleware (MiddlewareChain, notRewritten)
import TanStack.Start.ServerM (PublicServerM, ServerM, hideErrors, unsafeRunServerM)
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
type FormValidator input = FormSnapshot -> Either String input

-- | Why a call to a server function gave no output.
data ServerFnError
  = ValidationError String
  | HttpError Int String
  | ServerError String
  | RedirectError Foreign
  | NotFoundError

instance Eq ServerFnError where
  eq = case _, _ of
    ValidationError a, ValidationError b -> a == b
    HttpError s1 m1, HttpError s2 m2 -> s1 == s2 && m1 == m2
    ServerError a, ServerError b -> a == b
    RedirectError a, RedirectError b -> refEq_ a b
    NotFoundError, NotFoundError -> true
    _, _ -> false

instance Show ServerFnError where
  show = case _ of
    ValidationError msg -> "ValidationError(" <> show msg <> ")"
    HttpError status msg -> "HttpError(" <> show status <> ", " <> show msg <> ")"
    ServerError msg -> "ServerError(" <> show msg <> ")"
    RedirectError _ -> "RedirectError"
    NotFoundError -> "NotFoundError"

-- | Convert a `ServerFn` result into a `RouteOutcome` inside route loaders / `beforeLoad`,
-- | propagating `RedirectError` and `NotFoundError` directly to TanStack Router while leaving
-- | validation/HTTP/server errors explicit for caller handling.
serverFnToRouteOutcome :: forall a. Either ServerFnError a -> Either ServerFnError (RouteOutcome a)
serverFnToRouteOutcome = case _ of
  Right a -> Right (Ok a)
  Left (RedirectError raw) -> Right (Redirect (rawRedirect raw))
  Left NotFoundError -> Right NotFound
  Left other -> Left other

-- | Compiled TanStack Start RPC server function parameterized by HTTP method,
-- | validated input type, and wire-encoded output type.
foreign import data ServerFn :: Type -> Type -> Type -> Type

-- | Compiled TanStack Start server function returning a raw HTTP `WebResponse`
-- | (e.g. binary file download, PDF, CSV, or SSE stream).
foreign import data RawServerFn :: Type -> Type -> Type

-- | The HTTP endpoint URL of a compiled server function (e.g. for progressive-enhancement `<form action>`).
foreign import serverFnUrl :: forall method input output. ServerFn method input output -> String

-- | The HTTP endpoint URL of a compiled raw server function.
foreign import rawServerFnUrl :: forall method input. RawServerFn method input -> String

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

-- | The only optional field of `createFormServerFn` is `middleware :: MiddlewareChain ctx`.
class FormServerFnOptions :: RowList Type -> Row Type -> Constraint
class FormServerFnOptions options ctx | options -> ctx

instance FormServerFnOptions Nil ()
else instance FormServerFnOptions (Cons "middleware" (MiddlewareChain ctx) Nil) ctx
else instance
  Fail (Text "The only optional field of `createFormServerFn` is `middleware :: MiddlewareChain ctx`.") =>
  FormServerFnOptions options ctx

-- | Create a server function that receives a form. It is always a `POST`. `middleware` is
-- | optional.
createFormServerFn
  :: forall options list input ctx output
   . RowToList options list
  => FormServerFnOptions list ctx
  => Wire output
  => { formValidator :: FormValidator input
     , handler :: { data :: input, context :: Record ctx } -> ServerM output
     | options
     }
  -> ServerFn POST FormData output
createFormServerFn _ = notRewritten "createFormServerFn"

-- | Create a server function that returns a raw HTTP `ApiResponse` (binary, streaming, SSE,
-- | or custom content-type/status) rather than a `Wire`-encoded payload.
createRawServerFn
  :: forall method options list input ctx
   . IsHttpMethod method
  => RowToList options list
  => ServerFnOptions list input ctx
  => method
  -> { handler :: { data :: input, context :: Record ctx } -> ServerM ApiResponse | options }
  -> RawServerFn method input
createRawServerFn _ _ = notRewritten "createRawServerFn"

-- | The optional fields of `createPublicGetFn`: `inputValidator` and `notFoundCacheHeaders`.
-- | Public cacheable `GET` server functions do not accept `middleware`.
class PublicGetFnOptions :: RowList Type -> Type -> Constraint
class PublicGetFnOptions options input | options -> input

instance PublicGetFnOptions Nil Unit
else instance PublicGetFnOptions (Cons "inputValidator" (Foreign -> Either String input) Nil) input
else instance PublicGetFnOptions (Cons "notFoundCacheHeaders" (Array (Tuple String String)) Nil) Unit
else instance PublicGetFnOptions (Cons "inputValidator" (Foreign -> Either String input) (Cons "notFoundCacheHeaders" (Array (Tuple String String)) Nil)) input
else instance
  Fail (Text "The optional fields of `createPublicGetFn` are `inputValidator :: InputValidator input` and `notFoundCacheHeaders :: Array (Tuple String String)`. Public GET server functions do not accept `middleware`.") =>
  PublicGetFnOptions options input

-- | Create a public, CDN-cacheable `GET` server function.
-- |
-- | Its handler runs in `PublicServerM`, which statically prevents reading cookies,
-- | request headers, or mutating response headers/status. `cacheHeaders` receives the
-- | handler's `output` (use `\_ -> [...]` for static headers, or `\rec -> [...]` for
-- | per-record cache tags) and is attached automatically ONLY after the handler succeeds;
-- | optional `notFoundCacheHeaders` are attached only when the handler triggers
-- | `throwServerNotFound`. Unexpected errors never receive cache headers.
createPublicGetFn
  :: forall options list input output
   . RowToList options list
  => PublicGetFnOptions list input
  => Wire output
  => { cacheHeaders :: output -> Array (Tuple String String)
     , handler :: { data :: input } -> PublicServerM output
     | options
     }
  -> ServerFn GET input output
createPublicGetFn _ = notRewritten "createPublicGetFn"

-- | What a server function can receive: a form, or a value with a `Wire` instance.
class ServerFnInput input where
  encodeInput :: input -> Foreign

instance ServerFnInput FormData where
  encodeInput = unsafeToForeign
else instance Wire input => ServerFnInput input where
  encodeInput = unsafeToForeign <<< toWire

-- | Optional call-site options for `callServerFnWith` / `useServerFnWith`.
type CallServerFnOptions =
  ( headers :: Object String
  , signal :: AbortSignal
  )

-- | Call a server function. Pass `unit` if it takes no input.
callServerFn
  :: forall method input output
   . ServerFnInput input
  => Wire output
  => ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFn = callServerFnWith {}

-- | Call a server function with optional `headers` and/or `signal`.
callServerFnWith
  :: forall method input output opts opts_
   . Union opts opts_ CallServerFnOptions
  => ServerFnInput input
  => Wire output
  => Record opts
  -> ServerFn method input output
  -> input
  -> Aff (Either ServerFnError output)
callServerFnWith opts fn input = do
  result <- try (toAffE (runEffectFn3 invokeServerFn_ fn (encodeInput input) opts))
  pure case result of
    Right output -> Right (fromWire output)
    Left err -> Left (classifyError err)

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
callServerFnWithSignal signal = callServerFnWith { signal }

-- | Call a raw HTTP server function and receive its `WebResponse`.
callRawServerFn
  :: forall method input
   . ServerFnInput input
  => RawServerFn method input
  -> input
  -> Aff (Either ServerFnError WebResponse)
callRawServerFn = callRawServerFnWith {}

-- | Call a raw HTTP server function with optional `headers` and/or `signal`.
callRawServerFnWith
  :: forall method input opts opts_
   . Union opts opts_ CallServerFnOptions
  => ServerFnInput input
  => Record opts
  -> RawServerFn method input
  -> input
  -> Aff (Either ServerFnError WebResponse)
callRawServerFnWith opts fn input = do
  result <- try (toAffE (runEffectFn3 invokeRawServerFn_ fn (encodeInput input) opts))
  pure case result of
    Right res -> Right res
    Left err -> Left (classifyError err)

foreign import data UseServerFn :: Type -> Type

-- | `callServerFn` for components. It also follows a redirect from the server function.
useServerFn
  :: forall method input output
   . ServerFnInput input
  => Wire output
  => ServerFn method input output
  -> Hook UseServerFn (input -> Aff (Either ServerFnError output))
useServerFn fn = unsafeHook do
  wrapped <- runEffectFn1 useServerFnSafe_ fn
  runEffectFn2 useMemo1_ callServerFn wrapped

-- | Like `useServerFn`, also accepting call-site `headers` and/or `signal`.
useServerFnWith
  :: forall method input output opts opts_
   . Union opts opts_ CallServerFnOptions
  => ServerFnInput input
  => Wire output
  => ServerFn method input output
  -> Hook UseServerFn (Record opts -> input -> Aff (Either ServerFnError output))
useServerFnWith fn = unsafeHook do
  wrapped <- runEffectFn1 useServerFnSafe_ fn
  runEffectFn2 useMemo1_ (\w opts input -> callServerFnWith opts w input) wrapped

-- | `callRawServerFn` for components. Follows redirects thrown by the raw server function.
useRawServerFn
  :: forall method input
   . ServerFnInput input
  => RawServerFn method input
  -> Hook UseServerFn (input -> Aff (Either ServerFnError WebResponse))
useRawServerFn fn = unsafeHook do
  wrapped <- runEffectFn1 useRawServerFnSafe_ fn
  runEffectFn2 useMemo1_ callRawServerFn wrapped

-- | Like `useRawServerFn`, also accepting call-site `headers` and/or `signal`.
useRawServerFnWith
  :: forall method input opts opts_
   . Union opts opts_ CallServerFnOptions
  => ServerFnInput input
  => RawServerFn method input
  -> Hook UseServerFn (Record opts -> input -> Aff (Either ServerFnError WebResponse))
useRawServerFnWith fn = unsafeHook do
  wrapped <- runEffectFn1 useRawServerFnSafe_ fn
  runEffectFn2 useMemo1_ (\w opts input -> callRawServerFnWith opts w input) wrapped

-- | A function that only runs on the server. Its body is not in the client bundle.
createServerOnlyFn :: forall a b. (a -> ServerM b) -> (a -> ServerM b)
createServerOnlyFn _ = notRewritten "createServerOnlyFn"

-- | A function that only runs in the browser. Its body is not in the server bundle.
createClientOnlyFn :: forall a b. (a -> ClientM b) -> (a -> ClientM b)
createClientOnlyFn _ = notRewritten "createClientOnlyFn"

-- | A function with one body for the server (`ServerM`) and one for the browser (`ClientAffM`).
createIsomorphicFn :: forall a b. { server :: a -> ServerM b, client :: a -> ClientAffM b } -> (a -> Aff b)
createIsomorphicFn _ = notRewritten "createIsomorphicFn"

-- | Internal bridge helper used by transformed `inputValidator` calls.
runValidatorOrThrow :: forall input. InputValidator input -> Foreign -> input
runValidatorOrThrow validator raw = case validator raw of
  Right ok -> ok
  Left msg -> throwValidationError_ msg

-- | Internal bridge helper used by transformed `formValidator` calls (verifies `FormData` instance).
runFormValidatorOrThrow :: forall input. FormValidator input -> Foreign -> Effect input
runFormValidatorOrThrow validator raw =
  case checkFormData_ Left Right raw of
    Left msg -> throwValidationError_ msg
    Right fd -> do
      snapshot <- snapshotFormData fd
      case validator snapshot of
        Right ok -> pure ok
        Left msg -> throwValidationError_ msg

-- | Internal bridge helper encoding a `ServerM output` result via `Wire` into a `Promise WireValue`.
runServerMToWirePromise :: forall a. Wire a => ServerM a -> Effect (Promise WireValue)
runServerMToWirePromise m = hideErrors <$> fromAff (map toWire (unsafeRunServerM m))

-- | Internal bridge helper converting a `ServerM ApiResponse` into `Effect (Promise WebResponse)`.
runServerMToWebResponse :: ServerM ApiResponse -> Effect (Promise WebResponse)
runServerMToWebResponse m = hideErrors <$> fromAff (unsafeRunServerM m >>= liftEffect <<< toWebResponse)

-- | Internal bridge helper converting a `ServerM a` into `Effect (Promise a)`.
runServerMToPromise :: forall a. ServerM a -> Effect (Promise a)
runServerMToPromise = fromAff <<< unsafeRunServerM

-- | Internal bridge helper converting a `ClientAffM a` into `Effect (Promise a)`.
runClientAffMToPromise :: forall a. ClientAffM a -> Effect (Promise a)
runClientAffMToPromise = fromAff <<< unsafeRunClientAffM

foreign import invokeServerFn_ :: forall m i o opts. EffectFn3 (ServerFn m i o) Foreign opts (Promise WireValue)
foreign import invokeRawServerFn_ :: forall m i opts. EffectFn3 (RawServerFn m i) Foreign opts (Promise WebResponse)
foreign import useServerFnSafe_ :: forall m i o. EffectFn1 (ServerFn m i o) (ServerFn m i o)
foreign import useRawServerFnSafe_ :: forall m i. EffectFn1 (RawServerFn m i) (RawServerFn m i)
foreign import useMemo1_ :: forall a b. EffectFn2 (a -> b) a b
foreign import refEq_ :: Foreign -> Foreign -> Boolean

foreign import checkFormData_
  :: (String -> Either String FormData)
  -> (FormData -> Either String FormData)
  -> Foreign
  -> Either String FormData

validationPrefix :: String
validationPrefix = "__PS_VALIDATION_ERROR__:"

throwValidationError_ :: forall a. String -> a
throwValidationError_ msg = throwTaggedError_ (validationPrefix <> msg)

foreign import throwTaggedError_ :: forall a. String -> a

-- The transport preserves the message prefix even if the JS symbol is lost.
classifyError :: Error -> ServerFnError
classifyError err =
  let info = errorInfo_ err
  in case toMaybe info.redirect, toMaybe info.http of
    Just redirect, _ -> RedirectError redirect
    _, _ | info.notFound -> NotFoundError
    _, Just http -> HttpError http.status http.message
    _, _ -> case String.stripPrefix (String.Pattern validationPrefix) info.message of
      Just msg -> ValidationError msg
      Nothing | info.validation -> ValidationError info.message
      Nothing -> ServerError info.message

foreign import errorInfo_ :: Error ->
  { redirect :: Nullable Foreign
  , notFound :: Boolean
  , http :: Nullable { status :: Int, message :: String }
  , validation :: Boolean
  , message :: String
  }
