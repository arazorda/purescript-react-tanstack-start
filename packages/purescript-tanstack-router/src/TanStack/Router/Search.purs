-- | Composable, total URL search parameter codecs for `*Search.purs` modules.
-- |
-- | ```purescript
-- | type Search = { filter :: Maybe String, page :: Int }
-- |
-- | searchCodec :: SearchCodec Search
-- | searchCodec = recordSearchCodec
-- |   { filter: optionalParam trimmedStringParam
-- |   , page: defaultedParam 1 intParam
-- |   }
-- | ```
module TanStack.Router.Search
  ( SearchParam
  , FieldCodec
  , stringParam
  , trimmedStringParam
  , intParam
  , numberParam
  , booleanParam
  , stringArrayParam
  , plainJsonParam
  , viaParam
  , optionalParam
  , defaultedParam
  , class SearchRecord
  , searchRecordEntryList
  , searchRecordEntries
  , SearchEntry
  , recordSearchCodec
  ) where

import Prelude

import Control.Alt ((<|>))
import Data.Array as Array
import Data.Either (hush)
import Data.Int as Int
import Data.List (List)
import Data.List as List
import Data.Maybe (Maybe(..), fromMaybe)
import Data.Number as Number
import Data.String (trim)
import Data.Symbol (class IsSymbol, reflectSymbol)
import Data.Traversable (traverse)
import Foreign as Foreign
import Foreign (Foreign)
import Prim.Row as Row
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import TanStack.Router.Route (SearchCodec)
import TanStack.Router.Serializable (class PlainJson, class Wire, safeFromWire, toPlainJson)
import Type.Proxy (Proxy(..))
import Unsafe.Coerce (unsafeCoerce)

-- | Bidirectional parser/serializer for a single URL search parameter value.
newtype SearchParam a = SearchParam
  { parse :: Foreign -> Maybe a
  , serialize :: a -> Maybe Foreign
  }

-- | How a field in a search record is parsed and serialized (`Nothing` omits the key from the URL).
newtype FieldCodec a = FieldCodec
  { parse :: Foreign -> a
  , serialize :: a -> Maybe Foreign
  }

rawString :: Foreign -> Maybe String
rawString = hush <<< safeFromWire

-- TanStack parses JSON scalars in query strings. Use JS number formatting
-- so an integer such as 1999 remains "1999" instead of "1999.0".
stringScalar :: Foreign -> Maybe String
stringScalar raw = case Foreign.typeOf raw of
  "string" -> rawString raw
  "number" -> numberString_ <$> hush (safeFromWire raw)
  "boolean" -> show <$> (hush (safeFromWire raw) :: Maybe Boolean)
  _ -> Nothing

isMissing :: Foreign -> Boolean
isMissing raw = Foreign.isNull raw || Foreign.isUndefined raw

-- | Any non-null string search parameter.
stringParam :: SearchParam String
stringParam = SearchParam
  { parse: stringScalar
  , serialize: Just <<< unsafeCoerce
  }

-- | String search parameter that trims whitespace and treats empty strings as missing.
trimmedStringParam :: SearchParam String
trimmedStringParam = SearchParam
  { parse: \raw -> case stringScalar raw of
      Just s ->
        let
          t = trim s
        in
          if t == "" then Nothing else Just t
      Nothing -> Nothing
  , serialize: \s ->
      let
        t = trim s
      in
        if t == "" then Nothing else Just (unsafeCoerce t)
  }

-- | Integer search parameter (accepts both numbers and numeric strings such as `"2"`).
intParam :: SearchParam Int
intParam = SearchParam
  { parse: \raw -> case hush (safeFromWire raw) of
      Just n -> Just n
      Nothing -> rawString raw >>= (Int.fromString <<< trim)
  , serialize: Just <<< unsafeCoerce
  }

-- | Finite floating-point search parameter (accepts numbers and strict numeric strings).
numberParam :: SearchParam Number
numberParam = SearchParam
  { parse: \raw -> hush (safeFromWire raw) <|> do
      str <- trim <$> rawString raw
      let n = parseNumber_ str
      if str /= "" && Number.isFinite n then Just n else Nothing
  , serialize: \n -> if Number.isFinite n then Just (unsafeCoerce n) else Nothing
  }

-- | Boolean search parameter (accepts booleans as well as `"true"` / `"false"`).
booleanParam :: SearchParam Boolean
booleanParam = SearchParam
  { parse: \raw -> case hush (safeFromWire raw) of
      Just b -> Just b
      Nothing -> case rawString raw of
        Just "true" -> Just true
        Just "false" -> Just false
        _ -> Nothing
  , serialize: Just <<< unsafeCoerce
  }

-- | Array of strings search parameter (coerces a single string to a 1-element array).
stringArrayParam :: SearchParam (Array String)
stringArrayParam = SearchParam
  { parse: \raw ->
      if Foreign.isArray raw then traverse stringScalar (Foreign.unsafeFromForeign raw)
      else Array.singleton <$> stringScalar raw
  , serialize: Just <<< unsafeCoerce
  }

-- | Structured JSON search parameter using `Wire` decoding and `PlainJson` encoding.
-- | Avoid nesting `Maybe` or `Unit` inside `optionalParam plainJsonParam`, since `PlainJson`
-- | encodes both `Nothing` and `unit` as JSON `null`.
plainJsonParam :: forall a. Wire a => PlainJson a => SearchParam a
plainJsonParam = SearchParam
  { parse: hush <<< safeFromWire
  , serialize: Just <<< toPlainJson
  }

-- | Adapt a `SearchParam` to a domain type (e.g. a sum type `SortOrder` or newtype).
viaParam :: forall a b. (a -> b) -> (b -> Maybe a) -> SearchParam b -> SearchParam a
viaParam encode decode (SearchParam p) = SearchParam
  { parse: \raw -> p.parse raw >>= decode
  , serialize: p.serialize <<< encode
  }

-- | An optional search parameter: missing or invalid values become `Nothing`, and `Nothing` is omitted from the URL.
optionalParam :: forall a. SearchParam a -> FieldCodec (Maybe a)
optionalParam (SearchParam p) = FieldCodec
  { parse: \raw -> if isMissing raw then Nothing else p.parse raw
  , serialize: (_ >>= p.serialize)
  }

-- | A search parameter with a default value: missing/invalid values fall back to `defaultVal`,
-- | and values equal to `defaultVal` are omitted from the URL to keep URLs clean.
defaultedParam :: forall a. Eq a => a -> SearchParam a -> FieldCodec a
defaultedParam defaultVal (SearchParam p) = FieldCodec
  { parse: \raw -> if isMissing raw then defaultVal else fromMaybe defaultVal (p.parse raw)
  , serialize: \v -> if v == defaultVal then Nothing else p.serialize v
  }

type SearchEntry =
  { key :: String
  , parse :: Foreign -> Foreign
  , serialize :: Foreign -> Maybe Foreign
  }

class SearchRecord (rl :: RowList Type) (row :: Row Type) | rl -> row where
  searchRecordEntryList :: Proxy rl -> Foreign -> List SearchEntry

instance SearchRecord Nil () where
  searchRecordEntryList _ _ = List.Nil

instance
  ( IsSymbol k
  , Row.Cons k a tailRow row
  , SearchRecord tail tailRow
  ) =>
  SearchRecord (Cons k (FieldCodec a) tail) row where
  searchRecordEntryList _ specRec =
    let
      key = reflectSymbol (Proxy :: Proxy k)
      FieldCodec fc = getField_ key specRec :: FieldCodec a
    in
      List.Cons
        { key
        , parse: unsafeCoerce fc.parse
        , serialize: unsafeCoerce fc.serialize
        }
        (searchRecordEntryList (Proxy :: Proxy tail) specRec)

searchRecordEntries :: forall rl row. SearchRecord rl row => Proxy rl -> Foreign -> Array SearchEntry
searchRecordEntries p specRec = Array.fromFoldable (searchRecordEntryList p specRec)

-- | Derive a total `SearchCodec` for a record from a matching record of `FieldCodec`s.
recordSearchCodec
  :: forall spec rl row
   . RowToList spec rl
  => SearchRecord rl row
  => Record spec
  -> SearchCodec (Record row)
recordSearchCodec spec =
  let
    entries = searchRecordEntries (Proxy :: Proxy rl) (unsafeCoerce spec)
  in
    { parse: parseRecord_ entries
    , serialize: \rec -> fromEntries_ (Array.mapMaybe (serializeField rec) entries)
    }
  where
  serializeField rec { key, serialize } = do
    value <- serialize (getField_ key (Foreign.unsafeToForeign rec))
    pure { key, value }

foreign import getField_ :: forall a. String -> Foreign -> a
foreign import numberString_ :: Number -> String
foreign import parseNumber_ :: String -> Number
foreign import parseRecord_ :: forall r. Array SearchEntry -> Foreign -> Record r
foreign import fromEntries_ :: Array { key :: String, value :: Foreign } -> Foreign
