module PrivateEnv where

import Prelude

import TanStack.Start (getPublicEnv)
import Type.Proxy (Proxy(..))
import Effect (Effect)
import Data.Maybe (Maybe)
bad :: Effect (Maybe String)
bad = getPublicEnv (Proxy :: Proxy "SECRET")
