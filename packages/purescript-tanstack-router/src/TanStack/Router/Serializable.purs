-- | Compile-time proof that a value is safely serializable across the
-- | TanStack Start server/client & SSR dehydration boundary.
-- |
-- | This class has no methods, so it carries zero runtime overhead while
-- | making it a compile-time error to return functions, `Effect`s, DOM nodes,
-- | or other non-serializable values from loaders or server functions.
module TanStack.Router.Serializable
  ( class Serializable
  , class SerializableRowList
  ) where

import Data.Either (Either)
import Data.Maybe (Maybe)
import Data.Nullable (Nullable)
import Data.Unit (Unit)
import Foreign.Object (Object)
import Prim.RowList (class RowToList, Cons, Nil, RowList)

class Serializable (a :: Type)

instance Serializable Unit
instance Serializable Boolean
instance Serializable Int
instance Serializable Number
instance Serializable String
instance Serializable a => Serializable (Array a)
instance Serializable a => Serializable (Maybe a)
instance (Serializable a, Serializable b) => Serializable (Either a b)
instance Serializable a => Serializable (Nullable a)
instance Serializable a => Serializable (Object a)
instance (RowToList r rl, SerializableRowList rl) => Serializable (Record r)

class SerializableRowList (rl :: RowList Type)

instance SerializableRowList Nil
instance (Serializable a, SerializableRowList tail) => SerializableRowList (Cons k a tail)
