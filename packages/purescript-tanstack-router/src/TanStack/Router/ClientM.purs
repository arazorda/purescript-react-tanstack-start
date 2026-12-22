-- | Code that needs a browser. Server code can't run it. Use it with `clientOnly`,
-- | `defineClientOnlyRoute` and `createClientOnlyFn`.
module TanStack.Router.ClientM
  ( ClientM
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

mkClientM :: forall a. Effect a -> ClientM a
mkClientM = ClientM
