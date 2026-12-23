module UnknownOption where

import Prelude

import Data.Either (Either(..))
import TanStack.Start (GET(..), createServerFn)
bad = createServerFn GET { validator: \_ -> Right 1, handler: \_ -> pure "ok" }
