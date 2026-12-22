-- | Code that needs the server, such as code that reads headers, cookies, secrets or a
-- | database. Components can't run it.
module TanStack.Start.ServerM
  ( ServerM
  , liftRouteOutcome
  , throwServerRedirect
  , throwServerNotFound
  , unsafeRunServerM
  , unsafeMkServerM
  , hideErrors
  ) where

import Prelude

import Control.Monad.Error.Class (class MonadError, class MonadThrow)
import Control.Promise (Promise)
import Effect.Aff (Aff)
import Effect.Aff.Class (class MonadAff)
import Effect.Class (class MonadEffect)
import Effect.Exception (Error)
import TanStack.Router.Route (RedirectTarget, RouteOutcome(..), runRouteOutcome)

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

-- | Lift a typed `RouteOutcome` (`Ok`, `Redirect`, or `NotFound`) into `ServerM`.
-- | Safe inside server functions and middleware — TanStack Start intercepts redirects
-- | and 404s cleanly across SSR and RPC boundaries.
liftRouteOutcome :: forall a. RouteOutcome a -> ServerM a
liftRouteOutcome = ServerM <<< runRouteOutcome

-- | Trigger a type-safe TanStack Router redirect from inside `ServerM`.
throwServerRedirect :: forall a. RedirectTarget -> ServerM a
throwServerRedirect target = liftRouteOutcome (Redirect target)

-- | Trigger a TanStack Router 404 (`notFound()`) from inside `ServerM`.
throwServerNotFound :: forall a. ServerM a
throwServerNotFound = liftRouteOutcome NotFound

-- | Internal runner used by `TanStack.Start.ServerFn`, `Middleware`, and API routes.
unsafeRunServerM :: forall a. ServerM a -> Aff a
unsafeRunServerM (ServerM aff) = aff

-- | Internal constructor for lifting server-only `Aff` operations into `ServerM`.
unsafeMkServerM :: forall a. Aff a -> ServerM a
unsafeMkServerM = ServerM

-- | TanStack Start sends the message of an uncaught error to the browser. Log the error
-- | and send a general message instead. In development the browser gets the original.
foreign import hideErrors :: forall a. Promise a -> Promise a
