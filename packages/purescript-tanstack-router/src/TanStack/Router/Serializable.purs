-- | Lossless, minification-safe, zero-copy-fast-path wire serialization across
-- | TanStack Start's SSR dehydration (`seroval`), streaming `Deferred` promises,
-- | and HTTP RPC boundaries.
-- |
-- | - Primitives (`Unit`, `Boolean`, `Int`, `Number`, `String`), `Array`, `Nullable`,
-- |   `Object`, `Deferred`, and plain `Record`s use an O(1) identity fast path.
-- | - PureScript ADTs (`Maybe`, `Either`, `Tuple`) are pattern-matched in PureScript
-- |   (never inspecting `constructor.name` or prototypes), so production Vite/Rolldown
-- |   minification and `purs-backend-es` work 100% reliably.
-- | - `safeFromWire :: Foreign -> Either String a` provides a total, untrusted-input-safe
-- |   decoder for `ServerFn` validators and external payloads.
-- | - `PlainJson` encodes standard tag-free JSON (e.g. `Maybe` as `null`/value) for
-- |   external REST APIs.
module TanStack.Router.Serializable
  ( WireValue
  , Deferred
  , defer
  , class Wire
  , toWire
  , fromWire
  , safeFromWire
  , class WireRowList
  , wireRowListEncoders
  , wireRowListDecoders
  , wireRowListSafeDecoders
  , class Serializable
  , class PlainJson
  , toPlainJson
  , class PlainJsonRowList
  , plainJsonRowListEncoders
  , WireEntry
  , SafeWireEntry
  ) where

import Prelude

import Control.Promise (Promise, fromAff)
import Data.Either (Either(..), either)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable)
import Data.Symbol (class IsSymbol, reflectSymbol)
import Data.Tuple (Tuple(..))
import Effect (Effect)
import Effect.Aff (Aff)
import Foreign (Foreign)
import Foreign.Object (Object)
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import React.Basic.DOM (TrustedHtml)
import Type.Proxy (Proxy(..))
import Unsafe.Coerce (unsafeCoerce)

-- | Opaque plain JS value guaranteed safe for JSON / Seroval wire transport.
foreign import data WireValue :: Type

-- | A streaming/deferred promise value transported across React 19 + TanStack Router SSR.
-- | Passed untouched via identity across SSR hydration so React 19 `use()` sees the exact
-- | hydrated promise instance without re-wrapping; decoded with `fromWire` inside `<Await>`.
foreign import data Deferred :: Type -> Type

-- | Start an `Aff a` immediately as a non-blocking `Deferred a` for streaming SSR.
defer :: forall a. Wire a => Aff a -> Effect (Deferred a)
defer aff = deferPromise_ =<< fromAff (map toWire aff)

-- | Typeclass proving a value can cross the server/client wire losslessly.
class Wire a where
  toWire :: a -> WireValue
  fromWire :: WireValue -> a
  safeFromWire :: Foreign -> Either String a

-- | Alias constraint preserved for readability.
class Wire a <= Serializable a
instance Wire a => Serializable a

type WireEntry = { key :: String, fn :: WireValue -> WireValue }
type SafeWireEntry = { key :: String, fn :: Foreign -> Either String WireValue }

instance Wire Unit where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_
  safeFromWire _ = Right unit

instance Wire Boolean where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_
  safeFromWire = safeDecodeBoolean_ Left Right

instance Wire Int where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_
  safeFromWire = safeDecodeInt_ Left Right

instance Wire Number where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_
  safeFromWire = safeDecodeNumber_ Left Right

instance Wire String where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_
  safeFromWire = safeDecodeString_ Left Right

instance Wire a => Wire (Array a) where
  toWire = unsafeCoerce (encodeArray_ (unsafeCoerce (toWire :: a -> WireValue)))
  fromWire = unsafeCoerce (decodeArray_ (unsafeCoerce (fromWire :: WireValue -> a)))
  safeFromWire = safeDecodeArray_ either Left Right (safeFromWire :: Foreign -> Either String a)

instance Wire a => Wire (Nullable a) where
  toWire = unsafeCoerce (encodeNullable_ (unsafeCoerce (toWire :: a -> WireValue)))
  fromWire = unsafeCoerce (decodeNullable_ (unsafeCoerce (fromWire :: WireValue -> a)))
  safeFromWire = safeDecodeNullable_ either Left Right (safeFromWire :: Foreign -> Either String a)

instance Wire a => Wire (Object a) where
  toWire = unsafeCoerce (encodeObject_ (unsafeCoerce (toWire :: a -> WireValue)))
  fromWire = unsafeCoerce (decodeObject_ (unsafeCoerce (fromWire :: WireValue -> a)))
  safeFromWire = safeDecodeObject_ either Left Right (safeFromWire :: Foreign -> Either String a)

-- | Pattern-matched in PureScript (never uses JS `constructor.name`), so production
-- | Vite/Rolldown minification and `purs-backend-es` are 100% safe.
instance Wire a => Wire (Maybe a) where
  toWire = case _ of
    Nothing -> wireNothing_
    Just a -> wireJust_ (toWire a)
  fromWire = decodeMaybe_ Nothing Just (fromWire :: WireValue -> a)
  safeFromWire = safeDecodeMaybe_ either Left Right Nothing Just (safeFromWire :: Foreign -> Either String a)

instance (Wire a, Wire b) => Wire (Either a b) where
  toWire = case _ of
    Left a -> wireLeft_ (toWire a)
    Right b -> wireRight_ (toWire b)
  fromWire = decodeEither_ Left Right (fromWire :: WireValue -> a) (fromWire :: WireValue -> b)
  safeFromWire = safeDecodeEither_ either either Left Right Left Right
    (safeFromWire :: Foreign -> Either String a)
    (safeFromWire :: Foreign -> Either String b)

instance (Wire a, Wire b) => Wire (Tuple a b) where
  toWire (Tuple a b) = wireTuple_ (toWire a) (toWire b)
  fromWire = decodeTuple_ Tuple (fromWire :: WireValue -> a) (fromWire :: WireValue -> b)
  safeFromWire = safeDecodeTuple_ either either Left Right Tuple
    (safeFromWire :: Foreign -> Either String a)
    (safeFromWire :: Foreign -> Either String b)

instance Wire a => Wire (Deferred a) where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_
  safeFromWire _ = Left "Deferred streams cannot be decoded from untrusted client input"

-- | HTML crosses from the server to the browser only.
instance Wire TrustedHtml where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_
  safeFromWire _ = Left "TrustedHtml cannot be decoded from untrusted client input"

instance (RowToList r rl, WireRowList rl) => Wire (Record r) where
  toWire = unsafeCoerce (encodeRecord_ (wireRowListEncoders (Proxy :: Proxy rl)))
  fromWire = unsafeCoerce (decodeRecord_ (wireRowListDecoders (Proxy :: Proxy rl)))
  safeFromWire = unsafeCoerce (safeDecodeRecord_ either Left Right (wireRowListSafeDecoders (Proxy :: Proxy rl)))

class WireRowList (rl :: RowList Type) where
  wireRowListEncoders :: Proxy rl -> Array WireEntry
  wireRowListDecoders :: Proxy rl -> Array WireEntry
  wireRowListSafeDecoders :: Proxy rl -> Array SafeWireEntry

instance WireRowList Nil where
  wireRowListEncoders _ = []
  wireRowListDecoders _ = []
  wireRowListSafeDecoders _ = []

instance (IsSymbol k, Wire a, WireRowList tail) => WireRowList (Cons k a tail) where
  wireRowListEncoders _ =
    [ { key: reflectSymbol (Proxy :: Proxy k)
      , fn: unsafeCoerce (toWire :: a -> WireValue)
      }
    ] <> wireRowListEncoders (Proxy :: Proxy tail)
  wireRowListDecoders _ =
    [ { key: reflectSymbol (Proxy :: Proxy k)
      , fn: unsafeCoerce (fromWire :: WireValue -> a)
      }
    ] <> wireRowListDecoders (Proxy :: Proxy tail)
  wireRowListSafeDecoders _ =
    [ { key: reflectSymbol (Proxy :: Proxy k)
      , fn: unsafeCoerce (safeFromWire :: Foreign -> Either String a)
      }
    ] <> wireRowListSafeDecoders (Proxy :: Proxy tail)

-- | Standard, tag-free JSON encoding for external REST APIs (`defineApiRoute`).
-- | Unlike `Wire` (which tags `Maybe` as `{ __ps: "J" | "N" }` for lossless nested ADTs),
-- | `PlainJson` serializes `Nothing` as `null` and `Just x` as `toPlainJson x`.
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
  toPlainJson (Tuple a b) = unsafeCoerce (wireTuple_ (unsafeCoerce (toPlainJson a)) (unsafeCoerce (toPlainJson b)))

instance (RowToList r rl, PlainJsonRowList rl) => PlainJson (Record r) where
  toPlainJson = unsafeCoerce (encodeRecord_ (plainJsonRowListEncoders (Proxy :: Proxy rl)))

class PlainJsonRowList (rl :: RowList Type) where
  plainJsonRowListEncoders :: Proxy rl -> Array WireEntry

instance PlainJsonRowList Nil where
  plainJsonRowListEncoders _ = []

instance (IsSymbol k, PlainJson a, PlainJsonRowList tail) => PlainJsonRowList (Cons k a tail) where
  plainJsonRowListEncoders _ =
    [ { key: reflectSymbol (Proxy :: Proxy k)
      , fn: unsafeCoerce (toPlainJson :: a -> Foreign)
      }
    ] <> plainJsonRowListEncoders (Proxy :: Proxy tail)

type FoldEither a = forall c. (String -> c) -> (a -> c) -> Either String a -> c

foreign import identityWire_ :: WireValue -> WireValue
foreign import nullJson_ :: Foreign
foreign import deferPromise_ :: forall a. Promise WireValue -> Effect (Deferred a)
foreign import wireNothing_ :: WireValue
foreign import wireJust_ :: WireValue -> WireValue
foreign import wireLeft_ :: WireValue -> WireValue
foreign import wireRight_ :: WireValue -> WireValue
foreign import wireTuple_ :: WireValue -> WireValue -> WireValue
foreign import decodeMaybe_ :: forall a. Maybe a -> (a -> Maybe a) -> (WireValue -> a) -> WireValue -> Maybe a
foreign import decodeEither_ :: forall a b. (a -> Either a b) -> (b -> Either a b) -> (WireValue -> a) -> (WireValue -> b) -> WireValue -> Either a b
foreign import decodeTuple_ :: forall a b. (a -> b -> Tuple a b) -> (WireValue -> a) -> (WireValue -> b) -> WireValue -> Tuple a b
foreign import encodeArray_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeArray_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeNullable_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeNullable_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeObject_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeObject_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeRecord_ :: Array WireEntry -> WireValue -> WireValue
foreign import decodeRecord_ :: Array WireEntry -> WireValue -> WireValue

foreign import safeDecodeBoolean_ :: (String -> Either String Boolean) -> (Boolean -> Either String Boolean) -> Foreign -> Either String Boolean
foreign import safeDecodeInt_ :: (String -> Either String Int) -> (Int -> Either String Int) -> Foreign -> Either String Int
foreign import safeDecodeNumber_ :: (String -> Either String Number) -> (Number -> Either String Number) -> Foreign -> Either String Number
foreign import safeDecodeString_ :: (String -> Either String String) -> (String -> Either String String) -> Foreign -> Either String String
foreign import safeDecodeArray_ :: forall a. FoldEither a -> (String -> Either String (Array a)) -> (Array a -> Either String (Array a)) -> (Foreign -> Either String a) -> Foreign -> Either String (Array a)
foreign import safeDecodeNullable_ :: forall a. FoldEither a -> (String -> Either String (Nullable a)) -> (Nullable a -> Either String (Nullable a)) -> (Foreign -> Either String a) -> Foreign -> Either String (Nullable a)
foreign import safeDecodeObject_ :: forall a. FoldEither a -> (String -> Either String (Object a)) -> (Object a -> Either String (Object a)) -> (Foreign -> Either String a) -> Foreign -> Either String (Object a)
foreign import safeDecodeMaybe_ :: forall a. FoldEither a -> (String -> Either String (Maybe a)) -> (Maybe a -> Either String (Maybe a)) -> Maybe a -> (a -> Maybe a) -> (Foreign -> Either String a) -> Foreign -> Either String (Maybe a)
foreign import safeDecodeEither_ :: forall a b. FoldEither a -> FoldEither b -> (String -> Either String (Either a b)) -> (Either a b -> Either String (Either a b)) -> (a -> Either a b) -> (b -> Either a b) -> (Foreign -> Either String a) -> (Foreign -> Either String b) -> Foreign -> Either String (Either a b)
foreign import safeDecodeTuple_ :: forall a b. FoldEither a -> FoldEither b -> (String -> Either String (Tuple a b)) -> (Tuple a b -> Either String (Tuple a b)) -> (a -> b -> Tuple a b) -> (Foreign -> Either String a) -> (Foreign -> Either String b) -> Foreign -> Either String (Tuple a b)
foreign import safeDecodeRecord_ :: forall r. FoldEither WireValue -> (String -> Either String r) -> (r -> Either String r) -> Array SafeWireEntry -> Foreign -> Either String r
