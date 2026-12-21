-- | Zero-cost client-only effect monad.
-- |
-- | Enforces at compile time that browser-only APIs (`window`, `localStorage`, DOM
-- | measurements, local-timezone formatting) cannot execute during SSR or inside `ServerM`.
-- | Use with `<ClientOnly>` (`TanStack.Router.Components.clientOnly`) or `createClientOnlyFn`.
module TanStack.Router.ClientM
  ( ClientM
  , runClientM
  , mkClientM
  ) where

import Prelude

import Control.Monad.Error.Class (class MonadError, class MonadThrow)
import Effect (Effect)
import Effect.Class (class MonadEffect)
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

runClientM :: forall a. ClientM a -> Effect a
runClientM (ClientM eff) = eff

mkClientM :: forall a. Effect a -> ClientM a
mkClientM = ClientM
