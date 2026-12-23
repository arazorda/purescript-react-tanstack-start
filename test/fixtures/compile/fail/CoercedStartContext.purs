module CoercedStartContext where

import Prelude

import Safe.Coerce (coerce)
import TanStack.Start (StartContext)
bad :: StartContext () () -> StartContext (user :: String) ()
bad = coerce
