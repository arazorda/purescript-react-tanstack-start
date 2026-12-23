module PublicGetRejectsSetResponseHeader where

import Prelude

import Data.Tuple (Tuple(..))
import TanStack.Start (createPublicGetFn, setResponseHeader)
bad = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \_ -> setResponseHeader "x-foo" "bar"
  }
