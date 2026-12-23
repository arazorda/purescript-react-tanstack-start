-- | How values cross between the server and the browser: loader data, server function input
-- | and output, route context and streamed `Deferred` values.
-- |
-- | Plain data (`Int`, `String`, records, arrays) is passed on as it is. `Maybe`, `Either` and
-- | `Tuple` are encoded and decoded.
module TanStack.Router.Serializable
  ( WireValue
  , Deferred
  , defer
  , ByteStream
  , utf8Encode
  , utf8Decode
  , createByteStream
  , createSseStream
  , readByteStreamChunks
  , readByteStreamText
  , class Wire
  , wire
  , Codec
  , wireVia
  , unchanged
  , toWire
  , fromWire
  , safeFromWire
  , class WireRowList
  , wireRowListEntries
  , wireRowList
  , WireEntry
  , class PlainJson
  , toPlainJson
  , class PlainJsonRowList
  , plainJsonRowListEntries
  , plainJsonRowListEncoders
  , PlainJsonEntry
  ) where

import Prelude

import Control.Lazy (class Lazy)
import Control.Promise (Promise)
import Data.Array as Array
import Data.Array.NonEmpty (NonEmptyArray)
import Data.Array.NonEmpty as NEA
import Data.ArrayBuffer.Types (Uint8Array)
import Data.DateTime (DateTime)
import Data.DateTime.Instant (Instant)
import Data.DateTime.Instant as Instant
import Data.Either (Either(..), either, note)
import Data.Int as Int
import Data.JSDate (JSDate)
import Data.Lazy as Lazy
import Data.List (List)
import Data.List as List
import Data.Map (Map)
import Data.Map as Map
import Data.Maybe (Maybe(..), maybe)
import Data.Nullable (Nullable, toMaybe, toNullable)
import Data.Number as Number
import Data.Set (Set)
import Data.Set as Set
import Data.String as String
import Data.String.CodeUnits as SCU
import Data.String.Regex as Regex
import Data.String.Regex.Flags (noFlags)
import Data.String.Regex.Unsafe (unsafeRegex)
import Data.Symbol (class IsSymbol, reflectSymbol)
import Data.Time.Duration (Milliseconds(..))
import Data.Tuple (Tuple(..))
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Aff as Aff
import Effect.Class (liftEffect)
import Effect.Exception (Error)
import Effect.Exception as Exception
import Effect.Exception.Unsafe (unsafeThrow)
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Foreign as Foreign
import Foreign (Foreign)
import Foreign.Object (Object)
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import React.Basic.DOM (TrustedHtml)
import TanStack.Router.Promise (fromAff, toAffE)
import Type.Proxy (Proxy(..))
import Unsafe.Coerce (unsafeCoerce)

-- | An encoded value.
foreign import data WireValue :: Type

-- | A value that the server streams after the page. Show it with `await`.
foreign import data Deferred :: Type -> Type

-- | Start an `Aff` without waiting for it, and stream its result.
defer :: forall a. Wire a => Aff a -> Effect (Deferred a)
defer aff = deferPromise_ =<< fromAff (map toWire aff)

-- | Opaque Web `ReadableStream<Uint8Array>` shared by streaming API routes and `RawStream`.
foreign import data ByteStream :: Type

-- | Encode a UTF-8 `String` into a `Uint8Array`.
foreign import utf8Encode :: String -> Uint8Array

-- | Decode a UTF-8 `Uint8Array` into a `String`.
foreign import utf8Decode :: Uint8Array -> String

-- | Create a Web `ReadableStream<Uint8Array>` backed by a PureScript `Aff` producer.
-- | Cancelling the stream (e.g. when an SSE client disconnects) kills the producer `Aff`
-- | fiber so `bracket` / `finally` cleanups run immediately.
createByteStream
  :: ( { enqueue :: Uint8Array -> Effect Unit
       , enqueueText :: String -> Effect Unit
       , close :: Effect Unit
       , error :: Error -> Effect Unit
       }
       -> Aff Unit
     )
  -> Effect ByteStream
createByteStream producer = runEffectFn1 createByteStream_ \ctrl onDone onError -> do
  fiber <- Aff.runAff
    ( case _ of
        Right _ -> onDone
        Left err -> onError err
    )
    (producer ctrl)
  pure (Aff.launchAff_ (Aff.killFiber (Exception.error "Stream cancelled") fiber))

-- | Create a Server-Sent Events (`text/event-stream`) `ByteStream`.
createSseStream
  :: ( { send :: { event :: Maybe String, id :: Maybe String, data :: String } -> Effect Unit
       , close :: Effect Unit
       }
       -> Aff Unit
     )
  -> Effect ByteStream
createSseStream producer =
  createByteStream \ctrl ->
    producer
      { send: ctrl.enqueueText <<< formatSseEvent
      , close: ctrl.close
      }

formatSseEvent :: { event :: Maybe String, id :: Maybe String, data :: String } -> String
formatSseEvent msg =
  maybe "" (\name -> "event: " <> clean name <> "\n") msg.event
    <> maybe "" (\id -> "id: " <> replace "\x00" "" (clean id) <> "\n") msg.id
    <> "data: " <> replace "\n" "\ndata: " normalized <> "\n\n"
  where
  replace pat val = String.replaceAll (String.Pattern pat) (String.Replacement val)
  clean = replace "\r" "" <<< replace "\n" ""
  normalized = replace "\r" "\n" (replace "\r\n" "\n" msg.data)

-- | Own the reader until EOF. Killing the fiber also cancels a pending read.
readByteStreamChunks :: ByteStream -> (Uint8Array -> Effect Unit) -> Aff Unit
readByteStreamChunks stream onChunk =
  Aff.generalBracket (liftEffect (runEffectFn1 openReader_ stream))
    { killed: cancel, failed: cancel, completed: \_ -> liftEffect <<< runEffectFn1 releaseReader_ }
    loop
  where
  cancel err reader = liftEffect (runEffectFn2 cancelReader_ reader err)
  loop reader = do
    chunk <- toAffE (runEffectFn1 readChunk_ reader)
    case toMaybe chunk.value of
      Just bytes -> liftEffect (onChunk bytes) *> loop reader
      Nothing | chunk.done -> pure unit
      Nothing -> loop reader

-- | Read UTF-8 incrementally, including characters split between chunks.
readByteStreamText :: ByteStream -> Aff String
readByteStreamText stream = do
  sink <- liftEffect textSink_
  readByteStreamChunks stream sink.write
  liftEffect sink.finish

-- | Types that can cross between the server and the browser. Give your own type an instance
-- | with `wireVia`, or derive it for a newtype:
-- |
-- | ```purs
-- | instance Wire Theme where
-- |   wire = wireVia themeName parseTheme
-- |
-- | derive newtype instance Wire UserId
-- | ```
class Wire a where
  wire :: Codec a

newtype Codec a = Codec
  { toWire :: a -> WireValue
  , fromWire :: WireValue -> a
  , safeFromWire :: Foreign -> Either String a
  }

-- | For a type that contains itself: `wire = Control.Lazy.defer \_ -> wireVia ...`.
instance Lazy (Codec a) where
  defer build =
    let
      codec = Lazy.defer \_ -> case build unit of Codec c -> c
    in
      Codec
        { toWire: \a -> (Lazy.force codec).toWire a
        , fromWire: \w -> (Lazy.force codec).fromWire w
        , safeFromWire: \f -> (Lazy.force codec).safeFromWire f
        }

-- | Send an `a` as a `b`. The `Left` text is the validation error for a server function's
-- | input.
wireVia :: forall a b. Wire b => (a -> b) -> (b -> Either String a) -> Codec a
wireVia to from = case wire of
  Codec b -> Codec
    { toWire: \a -> b.toWire (to a)
    , fromWire: \w -> either unsafeThrow identity (from (b.fromWire w))
    , safeFromWire: \f -> b.safeFromWire f >>= from
    }

toWire :: forall a. Wire a => a -> WireValue
toWire = case wire of Codec codec -> codec.toWire

fromWire :: forall a. Wire a => WireValue -> a
fromWire = case wire of Codec codec -> codec.fromWire

-- | Check and decode a value from outside, such as the input of a server function.
safeFromWire :: forall a. Wire a => Foreign -> Either String a
safeFromWire = case wire of Codec codec -> codec.safeFromWire

-- | For values that are the same on both sides.
unchanged :: forall a. (Foreign -> Either String a) -> Codec a
unchanged safe = Codec
  { toWire: unsafeCoerce identityWire_
  , fromWire: unsafeCoerce identityWire_
  , safeFromWire: safe
  }

missing :: Foreign -> Boolean
missing raw = Foreign.isNull raw || Foreign.isUndefined raw

instance Wire Unit where
  wire = Codec
    { toWire: unsafeCoerce identityWire_
    , fromWire: const unit
    , safeFromWire: \raw -> if missing raw then Right unit else Left "Expected Unit"
    }

instance Wire Boolean where
  wire = unchanged \raw ->
    if Foreign.typeOf raw == "boolean" then Right (Foreign.unsafeFromForeign raw)
    else Left "Expected Boolean"

instance Wire Int where
  wire = unchanged \raw ->
    if Foreign.typeOf raw == "number" && inRange (Foreign.unsafeFromForeign raw)
      then Right (Foreign.unsafeFromForeign raw)
    else Left "Expected Int"
    where
    -- Avoid an intermediate Maybe per element when decoding numeric arrays.
    inRange n = n >= Int.toNumber bottom && n <= Int.toNumber top && Number.floor n == n

instance Wire Number where
  wire = unchanged \raw ->
    if Foreign.typeOf raw == "number" && Number.isFinite (Foreign.unsafeFromForeign raw)
      then Right (Foreign.unsafeFromForeign raw)
    else Left "Expected finite Number"

instance Wire String where
  wire = unchanged \raw ->
    if Foreign.typeOf raw == "string" then Right (Foreign.unsafeFromForeign raw)
    else Left "Expected String"

instance Wire Char where
  wire = wireVia SCU.singleton (note "Expected single-character String" <<< SCU.toChar)

instance Wire a => Wire (NonEmptyArray a) where
  wire = wireVia NEA.toArray (note "Expected non-empty Array" <<< NEA.fromArray)

instance Wire a => Wire (List a) where
  wire = wireVia Array.fromFoldable (Right <<< List.fromFoldable)

instance (Ord a, Wire a) => Wire (Set a) where
  wire = wireVia Array.fromFoldable (Right <<< Set.fromFoldable)

instance (Ord k, Wire k, Wire v) => Wire (Map k v) where
  wire = wireVia (Map.toUnfoldable :: Map k v -> Array (Tuple k v)) (Right <<< Map.fromFoldable)

-- Only accept timestamps with an explicit offset. JS Date silently rolls
-- invalid dates such as February 31 into the next month.
isoTimestamp :: Regex.Regex
isoTimestamp = unsafeRegex
  ("^([+-]\\d{6}|\\d{4})-(\\d{2})-(\\d{2})T" <> hoursMinutes
    <> ":[0-5]\\d(?:\\.\\d{1,9})?(?:Z|[+-]" <> hoursMinutes <> ")$") noFlags
  where
  hoursMinutes = "(?:[01]\\d|2[0-3]):[0-5]\\d"

parseIsoDate :: String -> Maybe JSDate
parseIsoDate str = do
  parts <- Regex.match isoTimestamp str
  case NEA.toArray parts of
    [ _, Just y, Just m, Just d ] -> do
      year <- Int.fromString y
      month <- Int.fromString m
      day <- Int.fromString d
      if month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth year month then
        toMaybe (parseIsoJsDate_ str)
      else Nothing
    _ -> Nothing
  where
  daysInMonth year month
    | month == 2 =
        if mod year 400 == 0 || (mod year 4 == 0 && mod year 100 /= 0) then 29 else 28
    | Array.elem month [ 4, 6, 9, 11 ] = 30
    | otherwise = 31

instance Wire JSDate where
  wire = wireVia jsDateToIso_ (note "Expected valid ISO date string" <<< parseIsoDate)

instance Wire Instant where
  wire = wireVia
    (\inst -> case Instant.unInstant inst of Milliseconds ms -> ms)
    (\ms -> note "Expected valid epoch millisecond timestamp" (Instant.instant (Milliseconds ms)))

instance Wire DateTime where
  wire = wireVia Instant.fromDateTime (Right <<< Instant.toDateTime)

base64Pattern :: Regex.Regex
base64Pattern = unsafeRegex "^[A-Za-z0-9+/]*={0,2}$" noFlags

instance Wire Uint8Array where
  wire = wireVia bytesToBase64_ \str ->
    note "Expected valid base64 string" $
      if mod (SCU.length str) 4 == 0 && Regex.test base64Pattern str then toMaybe (base64ToBytes_ str)
      else Nothing

instance Wire a => Wire (Array a) where
  wire = case wire :: Codec a of
    Codec a -> Codec
      { toWire: unsafeCoerce (encodeArray_ (unsafeCoerce a.toWire))
      , fromWire: unsafeCoerce (decodeArray_ (unsafeCoerce a.fromWire))
      , safeFromWire: safeDecodeArray_ either Left Right a.safeFromWire
      }

instance Wire a => Wire (Nullable a) where
  wire = case wire :: Codec a of
    Codec a -> Codec
      { toWire: unsafeCoerce (encodeNullable_ (unsafeCoerce a.toWire))
      , fromWire: unsafeCoerce (decodeNullable_ (unsafeCoerce a.fromWire))
      , safeFromWire: \raw -> if missing raw then Right (toNullable Nothing)
          else (toNullable <<< Just) <$> a.safeFromWire raw
      }

instance Wire a => Wire (Object a) where
  wire = case wire :: Codec a of
    Codec a -> Codec
      { toWire: unsafeCoerce (encodeObject_ (unsafeCoerce a.toWire))
      , fromWire: unsafeCoerce (decodeObject_ (unsafeCoerce a.fromWire))
      , safeFromWire: safeDecodeObject_ either Left Right a.safeFromWire
      }

tagged :: String -> WireValue -> WireValue
tagged tag v = unsafeCoerce { "__ps": tag, v: payload_ v }

withPath :: forall a. String -> Either String a -> Either String a
withPath path = either (\err -> Left (path <> ": " <> err)) Right

decodePayload :: forall a. String -> (Foreign -> Either String a) -> Foreign -> Either String a
decodePayload name decode raw
  | hasPayload_ raw = withPath name (decode (getPayload_ raw))
  | otherwise = Left (name <> ": missing \"v\" field")

wireTag :: WireValue -> Maybe String
wireTag = toMaybe <<< tag_ <<< Foreign.unsafeToForeign

wirePayload :: WireValue -> WireValue
wirePayload = unsafeCoerce <<< getPayload_ <<< Foreign.unsafeToForeign

instance Wire a => Wire (Maybe a) where
  wire = case wire of
    Codec a -> Codec
      { toWire: case _ of
          Nothing -> unsafeCoerce { "__ps": "N" }
          Just value -> tagged "J" (a.toWire value)
      , fromWire: \w -> case wireTag w of
          Just "J" -> Just (a.fromWire (wirePayload w))
          _ -> Nothing
      , safeFromWire: \raw -> case toMaybe (tag_ raw) of
          Just "N" -> Right Nothing
          Just "J" -> Just <$> decodePayload "Just" a.safeFromWire raw
          _ | missing raw -> Right Nothing
          _ -> case a.safeFromWire raw of
            Right x -> Right (Just x)
            Left err -> Left ("Expected Maybe wire value or valid inner value (" <> err <> ")")
      }

instance (Wire a, Wire b) => Wire (Either a b) where
  wire = case wire, wire of
    Codec a, Codec b -> Codec
      { toWire: case _ of
          Left value -> tagged "L" (a.toWire value)
          Right value -> tagged "R" (b.toWire value)
      , fromWire: \w -> case wireTag w of
          Just "L" -> Left (a.fromWire (wirePayload w))
          Just "R" -> Right (b.fromWire (wirePayload w))
          _ -> unsafeThrow "Malformed Either wire value"
      , safeFromWire: \raw -> case toMaybe (tag_ raw) of
          Just "L" -> Left <$> decodePayload "Left" a.safeFromWire raw
          Just "R" -> Right <$> decodePayload "Right" b.safeFromWire raw
          _ -> Left "Expected Either wire object tagged L or R"
      }

instance (Wire a, Wire b) => Wire (Tuple a b) where
  wire = case wire, wire of
    Codec a, Codec b -> Codec
      { toWire: \(Tuple x y) -> unsafeCoerce [ a.toWire x, b.toWire y ]
      , fromWire: \w -> case unsafeCoerce w of
          [ x, y ] -> Tuple (a.fromWire x) (b.fromWire y)
          _ -> unsafeThrow "Malformed Tuple wire value"
      , safeFromWire: \raw ->
          if Foreign.isArray raw then case Foreign.unsafeFromForeign raw of
            [ x, y ] -> do
              left <- withPath "[0]" (a.safeFromWire x)
              right <- withPath "[1]" (b.safeFromWire y)
              pure (Tuple left right)
            _ -> Left "Expected 2-element Tuple array"
          else Left "Expected 2-element Tuple array"
      }

instance Wire a => Wire (Deferred a) where
  wire = unchanged \_ -> Left "A Deferred value can't be input"

-- | HTML crosses from the server to the browser only.
instance Wire TrustedHtml where
  wire = unchanged \_ -> Left "TrustedHtml can't be input"

instance (RowToList r rl, WireRowList rl) => Wire (Record r) where
  wire =
    let
      entries = wireRowList (Proxy :: Proxy rl)
    in
      Codec
        { toWire: unsafeCoerce (encodeRecord_ (entries <#> \{ key, codec: Codec c } -> { key, fn: c.toWire }))
        , fromWire: unsafeCoerce (decodeRecord_ (entries <#> \{ key, codec: Codec c } -> { key, fn: c.fromWire }))
        , safeFromWire: unsafeCoerce (safeDecodeRecord_ either Left Right (entries <#> \{ key, codec: Codec c } -> { key, fn: c.safeFromWire }))
        }

type WireEntry = { key :: String, codec :: Codec WireValue }

class WireRowList (rl :: RowList Type) where
  wireRowListEntries :: Proxy rl -> List WireEntry

instance WireRowList Nil where
  wireRowListEntries _ = List.Nil

instance (IsSymbol k, Wire a, WireRowList tail) => WireRowList (Cons k a tail) where
  wireRowListEntries _ =
    List.Cons
      { key: reflectSymbol (Proxy :: Proxy k), codec: unsafeCoerce (wire :: Codec a) }
      (wireRowListEntries (Proxy :: Proxy tail))

wireRowList :: forall rl. WireRowList rl => Proxy rl -> Array WireEntry
wireRowList = Array.fromFoldable <<< wireRowListEntries

-- | Ordinary JSON for other programs, such as the clients of an API route.
-- |
-- | Format notes:
-- | - `Nothing` encodes as `null` and `Just x` as `x`.
-- | - `JSDate` encodes as an ISO-8601 string; `Instant` and `DateTime` encode as numeric
-- |   epoch milliseconds; `Uint8Array` encodes as base64; `Map k v` encodes as `[[k, v], ...]`.
class PlainJson a where
  toPlainJson :: a -> Foreign

instance PlainJson Unit where
  toPlainJson _ = nullJson_

instance PlainJson Boolean where
  toPlainJson = unsafeCoerce identityWire_

instance PlainJson Int where
  toPlainJson = unsafeCoerce identityWire_

instance PlainJson Number where
  toPlainJson = unsafeCoerce identityWire_

instance PlainJson String where
  toPlainJson = unsafeCoerce identityWire_

instance PlainJson Char where
  toPlainJson = toPlainJson <<< SCU.singleton

instance PlainJson a => PlainJson (NonEmptyArray a) where
  toPlainJson = toPlainJson <<< NEA.toArray

instance PlainJson a => PlainJson (List a) where
  toPlainJson = toPlainJson <<< (Array.fromFoldable :: List a -> Array a)

instance PlainJson a => PlainJson (Set a) where
  toPlainJson = toPlainJson <<< (Array.fromFoldable :: Set a -> Array a)

instance (PlainJson k, PlainJson v) => PlainJson (Map k v) where
  toPlainJson = toPlainJson <<< (Map.toUnfoldable :: Map k v -> Array (Tuple k v))

instance PlainJson JSDate where
  toPlainJson = toPlainJson <<< jsDateToIso_

instance PlainJson Instant where
  toPlainJson inst = case Instant.unInstant inst of
    Milliseconds ms -> toPlainJson ms

instance PlainJson DateTime where
  toPlainJson = toPlainJson <<< Instant.fromDateTime

instance PlainJson Uint8Array where
  toPlainJson = toPlainJson <<< bytesToBase64_

instance PlainJson a => PlainJson (Array a) where
  toPlainJson = unsafeCoerce (encodeArray_ (unsafeCoerce (toPlainJson :: a -> Foreign)))

instance PlainJson a => PlainJson (Nullable a) where
  toPlainJson = unsafeCoerce (encodeNullable_ (unsafeCoerce (toPlainJson :: a -> Foreign)))

instance PlainJson a => PlainJson (Object a) where
  toPlainJson = unsafeCoerce (encodeObject_ (unsafeCoerce (toPlainJson :: a -> Foreign)))

instance PlainJson a => PlainJson (Maybe a) where
  toPlainJson = case _ of
    Nothing -> nullJson_
    Just a -> toPlainJson a

instance (PlainJson a, PlainJson b) => PlainJson (Tuple a b) where
  toPlainJson (Tuple a b) = Foreign.unsafeToForeign [ toPlainJson a, toPlainJson b ]

instance (RowToList r rl, PlainJsonRowList rl) => PlainJson (Record r) where
  toPlainJson = unsafeCoerce (encodeRecord_ (plainJsonRowListEncoders (Proxy :: Proxy rl)))

type PlainJsonEntry = { key :: String, fn :: WireValue -> WireValue }

class PlainJsonRowList (rl :: RowList Type) where
  plainJsonRowListEntries :: Proxy rl -> List PlainJsonEntry

instance PlainJsonRowList Nil where
  plainJsonRowListEntries _ = List.Nil

instance (IsSymbol k, PlainJson a, PlainJsonRowList tail) => PlainJsonRowList (Cons k a tail) where
  plainJsonRowListEntries _ =
    List.Cons
      { key: reflectSymbol (Proxy :: Proxy k)
      , fn: unsafeCoerce (toPlainJson :: a -> Foreign)
      }
      (plainJsonRowListEntries (Proxy :: Proxy tail))

plainJsonRowListEncoders :: forall rl. PlainJsonRowList rl => Proxy rl -> Array PlainJsonEntry
plainJsonRowListEncoders = Array.fromFoldable <<< plainJsonRowListEntries

type FoldEither a = forall c. (String -> c) -> (a -> c) -> Either String a -> c

foreign import identityWire_ :: WireValue -> WireValue
foreign import nullJson_ :: Foreign
foreign import deferPromise_ :: forall a. Promise WireValue -> Effect (Deferred a)
foreign import createByteStream_
  :: EffectFn1
       ( { enqueue :: Uint8Array -> Effect Unit
         , enqueueText :: String -> Effect Unit
         , close :: Effect Unit
         , error :: Error -> Effect Unit
         }
         -> Effect Unit
         -> (Error -> Effect Unit)
         -> Effect (Effect Unit)
       )
       ByteStream
foreign import data Reader :: Type
foreign import openReader_ :: EffectFn1 ByteStream Reader
foreign import readChunk_ :: EffectFn1 Reader (Promise { done :: Boolean, value :: Nullable Uint8Array })
foreign import releaseReader_ :: EffectFn1 Reader Unit
foreign import cancelReader_ :: EffectFn2 Reader Error Unit
foreign import textSink_ :: Effect { write :: Uint8Array -> Effect Unit, finish :: Effect String }
foreign import jsDateToIso_ :: JSDate -> String
foreign import parseIsoJsDate_ :: String -> Nullable JSDate
foreign import bytesToBase64_ :: Uint8Array -> String
foreign import base64ToBytes_ :: String -> Nullable Uint8Array
foreign import payload_ :: WireValue -> WireValue
foreign import tag_ :: Foreign -> Nullable String
foreign import hasPayload_ :: Foreign -> Boolean
foreign import getPayload_ :: Foreign -> Foreign
foreign import encodeArray_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeArray_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeNullable_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeNullable_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeObject_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeObject_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeRecord_ :: Array PlainJsonEntry -> WireValue -> WireValue
foreign import decodeRecord_ :: Array PlainJsonEntry -> WireValue -> WireValue

foreign import safeDecodeArray_ :: forall a. FoldEither a -> (String -> Either String (Array a)) -> (Array a -> Either String (Array a)) -> (Foreign -> Either String a) -> Foreign -> Either String (Array a)
foreign import safeDecodeObject_ :: forall a. FoldEither a -> (String -> Either String (Object a)) -> (Object a -> Either String (Object a)) -> (Foreign -> Either String a) -> Foreign -> Either String (Object a)
foreign import safeDecodeRecord_ :: forall r. FoldEither WireValue -> (String -> Either String r) -> (r -> Either String r) -> Array { key :: String, fn :: Foreign -> Either String WireValue } -> Foreign -> Either String r
