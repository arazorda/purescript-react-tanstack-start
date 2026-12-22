-- | The search params of `Routes.Index`.
module Routes.IndexSearch
  ( Search
  , searchCodec
  ) where

import Data.Maybe (Maybe)
import TanStack.Router (SearchCodec, optionalParam, recordSearchCodec, trimmedStringParam)

type Search =
  { filter :: Maybe String
  }

searchCodec :: SearchCodec Search
searchCodec = recordSearchCodec
  { filter: optionalParam trimmedStringParam
  }
