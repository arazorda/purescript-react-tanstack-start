-- | Convention-based bidirectional URL search codec paired automatically with `Routes.Index`.
-- | - `parse` is total (`Foreign -> Search`): malformed query strings never crash the route.
-- | - `serialize` emits clean URL params (`{}` when `Nothing`, `{ filter: q }` when `Just q`).
module Routes.IndexSearch
  ( Search
  , searchCodec
  ) where

import Prelude

import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe, toNullable)
import Data.String (trim)
import Foreign (Foreign)
import TanStack.Router.Route (SearchCodec)

type Search =
  { filter :: Maybe String
  }

searchCodec :: SearchCodec Search
searchCodec =
  { parse: \raw ->
      case toMaybe (readOptionalString_ "filter" raw) of
        Just s | trim s /= "" -> { filter: Just (trim s) }
        _ -> { filter: Nothing }
  , serialize: \s ->
      serializeOptionalString_ "filter" (toNullable s.filter)
  }

foreign import readOptionalString_ :: String -> Foreign -> Nullable String
foreign import serializeOptionalString_ :: String -> Nullable String -> Foreign
