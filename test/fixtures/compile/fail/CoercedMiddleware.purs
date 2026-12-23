module CoercedMiddleware where

import Prelude

import Safe.Coerce (coerce)
import TanStack.Start (MiddlewareChain)
bad :: MiddlewareChain () -> MiddlewareChain (user :: String)
bad = coerce
