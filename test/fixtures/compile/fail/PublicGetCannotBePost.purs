module PublicGetCannotBePost where

import Prelude

import Data.Tuple (Tuple(..))
import TanStack.Start (POST, ServerFn, createPublicGetFn)
bad :: ServerFn POST Unit String
bad = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public" ]
  , handler: \_ -> pure "ok"
  }
