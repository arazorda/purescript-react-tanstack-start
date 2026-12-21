-- | Convention-based bidirectional URL search codec paired automatically with `Routes.Index`.
-- | Written in 100% pure PureScript (zero JS FFI).
module Routes.IndexSearch
  ( Search
  , searchCodec
  ) where

import Prelude

import Control.Monad.Except (runExcept)
import Data.Either (hush)
import Data.Maybe (Maybe(..))
import Data.String (trim)
import Foreign (readString)
import Foreign.Index (readProp)
import Foreign.Object as Object
import TanStack.Router (SearchCodec, emptySearch, searchObject)

type Search =
  { filter :: Maybe String
  }

searchCodec :: SearchCodec Search
searchCodec =
  { parse: \raw ->
      case hush (runExcept (readProp "filter" raw >>= readString)) of
        Just s | trim s /= "" -> { filter: Just (trim s) }
        _ -> { filter: Nothing }
  , serialize: \s ->
      case s.filter of
        Nothing -> emptySearch
        Just q | trim q == "" -> emptySearch
        Just q -> searchObject (Object.singleton "filter" q)
  }
