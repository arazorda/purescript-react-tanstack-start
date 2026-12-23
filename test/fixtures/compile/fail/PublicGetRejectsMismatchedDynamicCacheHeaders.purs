module PublicGetRejectsMismatchedDynamicCacheHeaders where

import Prelude

import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn)
bad = createPublicGetFn
  { cacheHeaders: \(n :: Int) -> [ Tuple "X-Id" (show n) ]
  , handler: \_ -> pure "ok"
  }
