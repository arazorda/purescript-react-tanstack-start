-- | Code that needs the server, such as code that reads headers, cookies, secrets or a
-- | database. Components can't run it.
module TanStack.Start.ServerM
  ( ServerM
  , PublicServerM
  , ServerToken
  , class MonadServer
  , serverToken_
  , class SameType
  , castSame
  , class PublicCacheHeaders
  , resolvePublicCacheHeaders
  , liftPublicServerM
  , liftRouteOutcome
  , throwServerRedirect
  , throwServerNotFound
  , unsafeRunServerM
  , unsafeMkServerM
  , unsafeRunPublicServerM
  , unsafeMkPublicServerM
  , hideErrors
  ) where

import Prelude

import Control.Monad.Error.Class (class MonadError, class MonadThrow)
import Control.Promise (Promise)
import Data.Tuple (Tuple)
import Effect.Aff (Aff)
import Effect.Aff.Class (class MonadAff, liftAff)
import Effect.Class (class MonadEffect)
import Effect.Exception (Error)
import Prim.TypeError (class Fail, Text)
import TanStack.Router.Route (RedirectTarget, RouteOutcome(..), runRouteOutcome)
import Type.Proxy (Proxy)

newtype ServerM a = ServerM (Aff a)

derive newtype instance Functor ServerM
derive newtype instance Apply ServerM
derive newtype instance Applicative ServerM
derive newtype instance Bind ServerM
derive newtype instance Monad ServerM
derive newtype instance MonadEffect ServerM
derive newtype instance MonadAff ServerM
derive newtype instance MonadThrow Error ServerM
derive newtype instance MonadError Error ServerM

-- | Server-only monad for public, cacheable `GET` server functions (`createPublicGetFn`).
-- | Has access to server environment variables, `ServerRef`, `AbortSignal`, and database/IO
-- | via `MonadAff`, but statically forbids reading cookies, request headers, or mutating
-- | response headers/status so CDN-cached responses cannot accidentally depend on per-user state.
newtype PublicServerM a = PublicServerM (Aff a)

derive newtype instance Functor PublicServerM
derive newtype instance Apply PublicServerM
derive newtype instance Applicative PublicServerM
derive newtype instance Bind PublicServerM
derive newtype instance Monad PublicServerM
derive newtype instance MonadEffect PublicServerM
derive newtype instance MonadAff PublicServerM
derive newtype instance MonadThrow Error PublicServerM
derive newtype instance MonadError Error PublicServerM

-- | Unexported constructor sealing `MonadServer` to `ServerM` and `PublicServerM`.
data ServerToken = ServerToken

-- | Sealed class for server-only monads (`ServerM` and `PublicServerM`).
-- | Shared request-independent server helpers (`getServerEnv`, `readServerRef`,
-- | `getRequestSignal`, `throwServerNotFound`, etc.) work in both monads, while
-- | user code cannot forge instances for `Aff` or `ClientM`.
class MonadAff m <= MonadServer m where
  serverToken_ :: Proxy m -> ServerToken

instance MonadServer ServerM where
  serverToken_ _ = ServerToken

instance MonadServer PublicServerM where
  serverToken_ _ = ServerToken

class SameType :: Type -> Type -> Constraint
class SameType a b | a -> b, b -> a where
  castSame :: a -> b

instance SameType a a where
  castSame = identity

-- | Static (`Array (Tuple String String)`) or result-dependent
-- | (`output -> Array (Tuple String String)`) cache headers for `createPublicGetFn`.
class PublicCacheHeaders :: Type -> Type -> Constraint
class PublicCacheHeaders headers output where
  resolvePublicCacheHeaders :: headers -> output -> Array (Tuple String String)

instance PublicCacheHeaders (Array (Tuple String String)) output where
  resolvePublicCacheHeaders headers _ = headers

else instance (SameType output a, SameType b (Array (Tuple String String))) => PublicCacheHeaders (a -> b) output where
  resolvePublicCacheHeaders mkHeaders output = castSame (mkHeaders (castSame output))

else instance
  Fail (Text "`cacheHeaders` in `createPublicGetFn` must be `Array (Tuple String String)` or `output -> Array (Tuple String String)`.") =>
  PublicCacheHeaders headers output where
  resolvePublicCacheHeaders _ _ = []

-- | Lift a public server computation into full `ServerM` (e.g. to reuse a public data
-- | loader inside an authenticated server function or API route).
liftPublicServerM :: forall a. PublicServerM a -> ServerM a
liftPublicServerM (PublicServerM aff) = ServerM aff

-- | Lift a typed `RouteOutcome` (`Ok`, `Redirect`, or `NotFound`) into `ServerM` or `PublicServerM`.
-- | Safe inside server functions and middleware — TanStack Start intercepts redirects
-- | and 404s cleanly across SSR and RPC boundaries.
liftRouteOutcome :: forall m a. MonadServer m => RouteOutcome a -> m a
liftRouteOutcome = liftAff <<< runRouteOutcome

-- | Trigger a type-safe TanStack Router redirect from inside `ServerM` or `PublicServerM`.
throwServerRedirect :: forall m a. MonadServer m => RedirectTarget -> m a
throwServerRedirect target = liftRouteOutcome (Redirect target)

-- | Trigger a TanStack Router 404 (`notFound()`) from inside `ServerM` or `PublicServerM`.
throwServerNotFound :: forall m a. MonadServer m => m a
throwServerNotFound = liftRouteOutcome NotFound

-- | Internal runner used by `TanStack.Start.ServerFn`, `Middleware`, and API routes.
unsafeRunServerM :: forall a. ServerM a -> Aff a
unsafeRunServerM (ServerM aff) = aff

-- | Internal constructor for lifting server-only `Aff` operations into `ServerM`.
unsafeMkServerM :: forall a. Aff a -> ServerM a
unsafeMkServerM = ServerM

-- | Internal runner used by `TanStack.Start.Server` and `TanStack.Start.Testing`.
unsafeRunPublicServerM :: forall a. PublicServerM a -> Aff a
unsafeRunPublicServerM (PublicServerM aff) = aff

-- | Internal constructor for lifting server-only `Aff` operations into `PublicServerM`.
unsafeMkPublicServerM :: forall a. Aff a -> PublicServerM a
unsafeMkPublicServerM = PublicServerM

-- | TanStack Start sends the message of an uncaught error to the browser. Log the error
-- | and send a general message instead. In development the browser gets the original.
foreign import hideErrors :: forall a. Promise a -> Promise a
