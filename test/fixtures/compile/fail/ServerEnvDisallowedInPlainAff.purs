module ServerEnvDisallowedInPlainAff where

import Prelude

import Data.Maybe (Maybe)
import Effect.Aff (Aff)
import TanStack.Start (getServerEnv)
bad :: Aff (Maybe String)
bad = getServerEnv "SECRET"
