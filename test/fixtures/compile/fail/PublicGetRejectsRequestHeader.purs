module PublicGetRejectsRequestHeader where

import Prelude

import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, getRequestHeader)
bad = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \_ -> getRequestHeader "authorization"
  }
