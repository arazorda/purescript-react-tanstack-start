module CannotForgeMonadServer where

import Prelude

import Effect.Aff (Aff)
import Effect.Aff.Class (class MonadAff)
import Effect.Class (class MonadEffect)
import TanStack.Start (class MonadServer)
newtype FakeServer a = FakeServer (Aff a)
derive newtype instance Functor FakeServer
derive newtype instance Apply FakeServer
derive newtype instance Applicative FakeServer
derive newtype instance Bind FakeServer
derive newtype instance Monad FakeServer
derive newtype instance MonadEffect FakeServer
derive newtype instance MonadAff FakeServer
instance MonadServer FakeServer where
  serverToken_ _ = unit
