module Test.Codecs (wire, search, locales, filters) where

import Prelude

import Data.Array as Array
import Data.Either (Either(..), isLeft)
import Data.Foldable (for_)
import Data.JSDate as Date
import Data.Maybe (Maybe(..))
import Data.Number (infinity, nan)
import Data.String (Pattern(..), contains)
import Data.Tuple (Tuple(..))
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Foreign (unsafeToForeign)
import Foreign.Object as Object
import TanStack.Router.Locale as L
import TanStack.Router.Route (SearchCodec)
import TanStack.Router.Search as S
import TanStack.Router.Serializable (class Wire, WireValue, fromWire, safeFromWire, toWire)
import Test.Assert (check, equal)

foreign import jsonRoundTrip :: WireValue -> WireValue
foreign import location :: String -> L.RawLocalization

roundTrip :: forall a. Wire a => Eq a => Show a => a -> Aff Unit
roundTrip value = do
  let encoded = jsonRoundTrip (toWire value)
  equal "trusted JSON" value (fromWire encoded)
  equal "untrusted JSON" (Right value) (safeFromWire (unsafeToForeign encoded))

wire :: Aff Unit
wire = do
  for_ [ Nothing, Just Nothing, Just (Just 42) ] roundTrip
  for_ [ Left "oops", Right (Tuple 7 true) ] roundTrip
  roundTrip (Just unit)
  roundTrip (Left unit :: Either Unit (Maybe String))
  roundTrip 'Z'
  for_ [ bottom, top ] \(n :: Int) ->
    equal "Int boundary" (Right n) (safeFromWire (unsafeToForeign n))
  for_ [ -2147483649.0, 2147483648.0, nan, infinity, 3.14 ] \n ->
    check "invalid integer" (isLeft (safeFromWire (unsafeToForeign n) :: Either String Int))
  for_ [ unsafeToForeign true, unsafeToForeign "1", unsafeToForeign "not-an-int" ] \raw ->
    check "invalid integer type" (isLeft (safeFromWire raw :: Either String Int))
  check "multiple characters" (isLeft (safeFromWire (unsafeToForeign "too-long") :: Either String Char))
  equal "missing constructor ignores inherited properties"
    (Right { constructor: Nothing :: Maybe String }) (safeFromWire (unsafeToForeign {}))
  let missing = unsafeToForeign { items: [ unsafeToForeign { __ps: "L", v: unit }, unsafeToForeign { __ps: "R" } ] }
  check "missing tag payload retains its path" case safeFromWire missing :: Either String { items :: Array (Either Unit (Maybe String)) } of
    Left msg -> contains (Pattern ".items: [1]: Right: missing") msg
    Right _ -> false
  for_
    [ "not-a-date", "0", "2026/01/01", "2026-02-31T00:00:00Z", "1900-02-29T12:00:00Z"
    , "2024-04-31T12:00:00Z", "2024-01-01T24:00:00Z", "2024-01-01T12:00:00+24:00", "2024-01-01T12:00:00+01:60"
    ] \s -> check ("invalid date " <> s) (isLeft (safeFromWire (unsafeToForeign s) :: Either String Date.JSDate))
  for_
    [ "0000-02-29T00:00:00.000Z", "2000-02-29T23:59:59.123+04:00", "-000001-03-01T00:00:00Z", "+010000-01-01T00:00:00Z" ]
    \s -> do
      expected <- liftEffect (Date.parse s)
      case safeFromWire (unsafeToForeign s) of
        Left reason -> check reason false
        Right date -> equal ("date " <> s) (Date.getTime expected) (Date.getTime date)

-- Exercise the public record codec so the compiler derives the field dictionaries.
parse :: forall a b. S.SearchParam a -> b -> Maybe a
parse param value = ((S.recordSearchCodec { key: S.optionalParam param }).parse (unsafeToForeign { key: value })).key

serialize :: forall a. Wire a => S.SearchParam a -> a -> Either String (Object.Object a)
serialize param value =
  let codec = S.recordSearchCodec { key: S.optionalParam param }
  in safeFromWire (codec.serialize { key: Just value })

filters :: SearchCodec { q :: Maybe String, category :: Maybe String }
filters = S.recordSearchCodec { q: S.optionalParam S.trimmedStringParam, category: S.optionalParam S.trimmedStringParam }

search :: Aff Unit
search = do
  let query = { q: Just "1999", category: Just "jazz" }
  equal "multiple filters" query (filters.parse (filters.serialize query))
  equal "int" (Just 42) (parse S.intParam "42")
  equal "trim int" (Just 42) (parse S.intParam " 42 ")
  equal "numeric int" (Just 7) (parse S.intParam 7)
  equal "invalid int" Nothing (parse S.intParam "nope")
  equal "number" (Just 3.5) (parse S.numberParam "3.5")
  for_ [ "12px", "Infinity" ] \s -> equal "invalid number" Nothing (parse S.numberParam s)
  for_ [ nan, infinity ] \n -> equal "nonfinite number" (Right Object.empty) (serialize S.numberParam n)
  equal "serialize number" (Right (Object.singleton "key" 3.5)) (serialize S.numberParam 3.5)
  equal "blank optional field" (Right Object.empty) (serialize S.trimmedStringParam "  ")
  equal "numeric title" (Just "1999") (parse S.trimmedStringParam 1999)
  equal "boolean title" (Just "true") (parse S.trimmedStringParam true)
  equal "NaN title" Nothing (parse S.trimmedStringParam nan)
  equal "object title" Nothing (parse S.trimmedStringParam {})
  equal "string" (Just "2001") (parse S.stringParam 2001)
  for_ [ true, false ] \b -> equal "boolean" (Just b) (parse S.booleanParam (show b))
  equal "single" (Just [ "one" ]) (parse S.stringArrayParam "one")
  equal "numeric single" (Just [ "1999" ]) (parse S.stringArrayParam 1999)
  equal "array" (Just [ "a", "b" ]) (parse S.stringArrayParam [ "a", "b" ])
  equal "mixed array" (Just [ "1999", "jazz" ]) (parse S.stringArrayParam [ unsafeToForeign 1999, unsafeToForeign "jazz" ])
  equal "nested object" Nothing (parse S.stringArrayParam [ {} ])

locales :: Aff Unit
locales = do
  let langs = L.defineLocales { code: identity, default: "en", prefixed: [ "fr" ] }
      external = L.localizationFromRaw (location "//evil.com")
      percent = L.localizationFromRaw (location "/posts/100%")
  equal "default locale" "en" (L.localeOf langs external)
  equal "relative links" "/evil.com" (L.localizedHref langs "en" external)
  equal "prefixed relative links" "/fr/evil.com" (L.localizedHref langs "fr" external)
  equal "escaped percent" "/posts/100%25" (L.localizedHref langs "en" percent)
  let links = L.alternateLinks langs { origin: "https://example.com/" } percent
  equal "alternate count" 3 (Array.length links)
