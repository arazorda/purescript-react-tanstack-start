-- | How values cross between the server and the browser: loader data, server function input
-- | and output, route context and streamed `Deferred` values.
-- |
-- | Plain data (`Int`, `String`, records, arrays) is passed on as it is. `Maybe`, `Either` and
-- | `Tuple` are encoded and decoded.
module TanStack.Router.Serializable
  ( WireValue
  , Deferred
  , defer
  , class Wire
  , wire
  , Codec
  , wireVia
  , toWire
  , fromWire
  , safeFromWire
  , class WireRowList
  , wireRowList
  , WireEntry
  , class PlainJson
  , toPlainJson
  , class PlainJsonRowList
  , plainJsonRowListEncoders
  , PlainJsonEntry
  ) where

import Prelude

import Control.Lazy (class Lazy)
import Control.Promise (Promise, fromAff)
import Data.Either (Either(..), either)
import Data.Lazy as Lazy
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable)
import Data.Symbol (class IsSymbol, reflectSymbol)
import Data.Tuple (Tuple(..))
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Exception.Unsafe (unsafeThrow)
import Foreign (Foreign)
import Foreign.Object (Object)
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import React.Basic.DOM (TrustedHtml)
import Type.Proxy (Proxy(..))
import Unsafe.Coerce (unsafeCoerce)

-- | An encoded value.
foreign import data WireValue :: Type

-- | A value that the server streams after the page. Show it with `await`.
foreign import data Deferred :: Type -> Type

-- | Start an `Aff` without waiting for it, and stream its result.
defer :: forall a. Wire a => Aff a -> Effect (Deferred a)
defer aff = deferPromise_ =<< fromAff (map toWire aff)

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

instance Wire Unit where
  wire = unchanged \_ -> Right unit

instance Wire Boolean where
  wire = unchanged (safeDecodeBoolean_ Left Right)

instance Wire Int where
  wire = unchanged (safeDecodeInt_ Left Right)

instance Wire Number where
  wire = unchanged (safeDecodeNumber_ Left Right)

instance Wire String where
  wire = unchanged (safeDecodeString_ Left Right)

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
      , safeFromWire: safeDecodeNullable_ either Left Right a.safeFromWire
      }

instance Wire a => Wire (Object a) where
  wire = case wire :: Codec a of
    Codec a -> Codec
      { toWire: unsafeCoerce (encodeObject_ (unsafeCoerce a.toWire))
      , fromWire: unsafeCoerce (decodeObject_ (unsafeCoerce a.fromWire))
      , safeFromWire: safeDecodeObject_ either Left Right a.safeFromWire
      }

instance Wire a => Wire (Maybe a) where
  wire = case wire of
    Codec a -> Codec
      { toWire: case _ of
          Nothing -> wireNothing_
          Just value -> wireJust_ (a.toWire value)
      , fromWire: decodeMaybe_ Nothing Just a.fromWire
      , safeFromWire: safeDecodeMaybe_ either Left Right Nothing Just a.safeFromWire
      }

instance (Wire a, Wire b) => Wire (Either a b) where
  wire = case wire, wire of
    Codec a, Codec b -> Codec
      { toWire: case _ of
          Left value -> wireLeft_ (a.toWire value)
          Right value -> wireRight_ (b.toWire value)
      , fromWire: decodeEither_ Left Right a.fromWire b.fromWire
      , safeFromWire: safeDecodeEither_ either either Left Right Left Right a.safeFromWire b.safeFromWire
      }

instance (Wire a, Wire b) => Wire (Tuple a b) where
  wire = case wire, wire of
    Codec a, Codec b -> Codec
      { toWire: \(Tuple x y) -> wireTuple_ (a.toWire x) (b.toWire y)
      , fromWire: decodeTuple_ Tuple a.fromWire b.fromWire
      , safeFromWire: safeDecodeTuple_ either either Left Right Tuple a.safeFromWire b.safeFromWire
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
  wireRowList :: Proxy rl -> Array WireEntry

instance WireRowList Nil where
  wireRowList _ = []

instance (IsSymbol k, Wire a, WireRowList tail) => WireRowList (Cons k a tail) where
  wireRowList _ =
    [ { key: reflectSymbol (Proxy :: Proxy k), codec: unsafeCoerce (wire :: Codec a) } ]
      <> wireRowList (Proxy :: Proxy tail)

-- | Ordinary JSON for other programs, such as the clients of an API route. `Nothing` is `null`,
-- | and `Just x` is `x`.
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

type PlainJsonEntry = { key :: String, fn :: WireValue -> WireValue }

class PlainJsonRowList (rl :: RowList Type) where
  plainJsonRowListEncoders :: Proxy rl -> Array PlainJsonEntry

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
foreign import encodeRecord_ :: Array PlainJsonEntry -> WireValue -> WireValue
foreign import decodeRecord_ :: Array PlainJsonEntry -> WireValue -> WireValue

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
foreign import safeDecodeRecord_ :: forall r. FoldEither WireValue -> (String -> Either String r) -> (r -> Either String r) -> Array { key :: String, fn :: Foreign -> Either String WireValue } -> Foreign -> Either String r
