-- | Code that needs a browser. Server code can't run it. Use `ClientM` with `clientOnly`,
-- | `defineClientOnlyRoute`, and `createClientOnlyFn`, and `ClientAffM` with `createIsomorphicFn`.
module TanStack.Router.ClientM
  ( ClientM
  , mkClientM
  , ClientAffM
  , mkClientAffM
  , liftClientM
  , unsafeRunClientAffM
  ) where

import Prelude

import Control.Monad.Error.Class (class MonadError, class MonadThrow)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Aff.Class (class MonadAff)
import Effect.Class (class MonadEffect, liftEffect)
import Effect.Exception (Error)

newtype ClientM a = ClientM (Effect a)

derive newtype instance Functor ClientM
derive newtype instance Apply ClientM
derive newtype instance Applicative ClientM
derive newtype instance Bind ClientM
derive newtype instance Monad ClientM
derive newtype instance MonadEffect ClientM
derive newtype instance MonadThrow Error ClientM
derive newtype instance MonadError Error ClientM

mkClientM :: forall a. Effect a -> ClientM a
mkClientM = ClientM

-- | Asynchronous browser-only computation (`Aff` gated to client execution).
newtype ClientAffM a = ClientAffM (Aff a)

derive newtype instance Functor ClientAffM
derive newtype instance Apply ClientAffM
derive newtype instance Applicative ClientAffM
derive newtype instance Bind ClientAffM
derive newtype instance Monad ClientAffM
derive newtype instance MonadEffect ClientAffM
derive newtype instance MonadAff ClientAffM
derive newtype instance MonadThrow Error ClientAffM
derive newtype instance MonadError Error ClientAffM

mkClientAffM :: forall a. Aff a -> ClientAffM a
mkClientAffM = ClientAffM

liftClientM :: forall a. ClientM a -> ClientAffM a
liftClientM (ClientM eff) = ClientAffM (liftEffect eff)

-- | Internal runner used by `vite-plugin-purescript-start` transformed `createIsomorphicFn`.
unsafeRunClientAffM :: forall a. ClientAffM a -> Aff a
unsafeRunClientAffM (ClientAffM aff) = aff
