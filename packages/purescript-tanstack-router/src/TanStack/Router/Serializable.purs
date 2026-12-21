-- | Lossless, zero-copy-fast-path wire serialization across TanStack Start's
-- | SSR dehydration (`seroval`) and HTTP RPC boundaries.
-- |
-- | - Primitives (`Unit`, `Boolean`, `Int`, `Number`, `String`), `Array`, `Nullable`,
-- |   `Object`, and `Record`s whose fields are all plain JS values use an O(1)
-- |   identity fast path (zero allocation, zero copy).
-- | - PureScript ADTs (`Maybe`, `Either`, `Tuple`, including nested `Maybe (Maybe a)`
-- |   and records containing ADTs) are encoded to plain JS objects on the server and
-- |   faithfully reconstructed as real PureScript instances on the client so pattern
-- |   matching never fails and `seroval` never throws `SerovalUnsupportedTypeError`.
-- | - Non-serializable types (functions, `Effect`, `Aff`, `Ref`, DOM nodes) have no
-- |   `Wire` instance and fail at compile time.
module TanStack.Router.Serializable
  ( WireValue
  , class Wire
  , toWire
  , fromWire
  , class WireRowList
  , wireRowListEncoders
  , wireRowListDecoders
  , class Serializable
  , WireEntry
  ) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable)
import Data.Symbol (class IsSymbol, reflectSymbol)
import Data.Tuple (Tuple(..))
import Foreign.Object (Object)
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import Type.Proxy (Proxy(..))
import Unsafe.Coerce (unsafeCoerce)

-- | Opaque plain JS value guaranteed safe for JSON / Seroval wire transport.
foreign import data WireValue :: Type

-- | Typeclass proving a value can cross the server/client wire losslessly.
class Wire a where
  toWire :: a -> WireValue
  fromWire :: WireValue -> a

-- | Alias constraint preserved for readability.
class Wire a <= Serializable a
instance Wire a => Serializable a

type WireEntry = { key :: String, fn :: WireValue -> WireValue }

instance Wire Unit where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_

instance Wire Boolean where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_

instance Wire Int where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_

instance Wire Number where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_

instance Wire String where
  toWire = unsafeCoerce identityWire_
  fromWire = unsafeCoerce identityWire_

instance Wire a => Wire (Array a) where
  toWire = unsafeCoerce (encodeArray_ (unsafeCoerce (toWire :: a -> WireValue)))
  fromWire = unsafeCoerce (decodeArray_ (unsafeCoerce (fromWire :: WireValue -> a)))

instance Wire a => Wire (Nullable a) where
  toWire = unsafeCoerce (encodeNullable_ (unsafeCoerce (toWire :: a -> WireValue)))
  fromWire = unsafeCoerce (decodeNullable_ (unsafeCoerce (fromWire :: WireValue -> a)))

instance Wire a => Wire (Object a) where
  toWire = unsafeCoerce (encodeObject_ (unsafeCoerce (toWire :: a -> WireValue)))
  fromWire = unsafeCoerce (decodeObject_ (unsafeCoerce (fromWire :: WireValue -> a)))

instance Wire a => Wire (Maybe a) where
  toWire = encodeMaybe_ (toWire :: a -> WireValue) "J"
  fromWire = decodeMaybe_ Nothing Just (fromWire :: WireValue -> a)

instance (Wire a, Wire b) => Wire (Either a b) where
  toWire = encodeEither_ (toWire :: a -> WireValue) (toWire :: b -> WireValue)
  fromWire = decodeEither_ Left Right (fromWire :: WireValue -> a) (fromWire :: WireValue -> b)

instance (Wire a, Wire b) => Wire (Tuple a b) where
  toWire = encodeTuple_ (toWire :: a -> WireValue) (toWire :: b -> WireValue)
  fromWire = decodeTuple_ Tuple (fromWire :: WireValue -> a) (fromWire :: WireValue -> b)

instance (RowToList r rl, WireRowList rl) => Wire (Record r) where
  toWire = unsafeCoerce (encodeRecord_ (wireRowListEncoders (Proxy :: Proxy rl)))
  fromWire = unsafeCoerce (decodeRecord_ (wireRowListDecoders (Proxy :: Proxy rl)))

class WireRowList (rl :: RowList Type) where
  wireRowListEncoders :: Proxy rl -> Array WireEntry
  wireRowListDecoders :: Proxy rl -> Array WireEntry

instance WireRowList Nil where
  wireRowListEncoders _ = []
  wireRowListDecoders _ = []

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

foreign import identityWire_ :: WireValue -> WireValue
foreign import encodeMaybe_ :: forall a. (a -> WireValue) -> String -> Maybe a -> WireValue
foreign import decodeMaybe_ :: forall a. Maybe a -> (a -> Maybe a) -> (WireValue -> a) -> WireValue -> Maybe a
foreign import encodeEither_ :: forall a b. (a -> WireValue) -> (b -> WireValue) -> Either a b -> WireValue
foreign import decodeEither_ :: forall a b. (a -> Either a b) -> (b -> Either a b) -> (WireValue -> a) -> (WireValue -> b) -> WireValue -> Either a b
foreign import encodeTuple_ :: forall a b. (a -> WireValue) -> (b -> WireValue) -> Tuple a b -> WireValue
foreign import decodeTuple_ :: forall a b. (a -> b -> Tuple a b) -> (WireValue -> a) -> (WireValue -> b) -> WireValue -> Tuple a b
foreign import encodeArray_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeArray_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeNullable_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeNullable_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeObject_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import decodeObject_ :: (WireValue -> WireValue) -> WireValue -> WireValue
foreign import encodeRecord_ :: Array WireEntry -> WireValue -> WireValue
foreign import decodeRecord_ :: Array WireEntry -> WireValue -> WireValue
