module PublicGetRejectsSetCookie where

import Prelude

import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, setCookie)
bad = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \_ -> setCookie "session" "x"
  }
