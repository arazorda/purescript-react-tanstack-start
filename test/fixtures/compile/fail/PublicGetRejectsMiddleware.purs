module PublicGetRejectsMiddleware where

import Prelude

import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, noFunctionMiddleware)
bad = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public" ]
  , middleware: noFunctionMiddleware
  , handler: \_ -> pure "ok"
  }
