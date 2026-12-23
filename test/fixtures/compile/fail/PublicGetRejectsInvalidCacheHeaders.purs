module PublicGetRejectsInvalidCacheHeaders where

import Prelude

import TanStack.Start (createPublicGetFn)
bad = createPublicGetFn
  { cacheHeaders: "public"
  , handler: \_ -> pure "ok"
  }
