module PublicGetRejectsCookieRead where

import Prelude

import Data.Maybe (Maybe)
import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, getCookie)
bad = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \_ -> getCookie "session" :: _ (Maybe String)
  }
