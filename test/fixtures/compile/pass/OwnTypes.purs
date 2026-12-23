module OwnTypes where

import Prelude

import Control.Lazy as Lazy
import Data.Array.NonEmpty (NonEmptyArray)
import Data.DateTime (DateTime)
import Data.DateTime.Instant (Instant)
import Data.Either (Either(..))
import Data.JSDate (JSDate)
import Data.List (List)
import Data.Map (Map)
import Data.Set (Set)
import Data.ArrayBuffer.Types (Uint8Array)
import TanStack.Router (class PlainJson, class Wire, wireVia)
data Theme = Light | Dark
instance Wire Theme where
  wire = wireVia (case _ of
    Light -> "light"
    Dark -> "dark") case _ of
    "light" -> Right Light
    "dark" -> Right Dark
    _ -> Left "Unknown theme"
newtype UserId = UserId Int
derive newtype instance Wire UserId
data Tree = Tree UserId (Array Tree)
instance Wire Tree where
  wire = Lazy.defer \_ -> wireVia (\(Tree id children) -> { id, children }) \r -> Right (Tree r.id r.children)
type StandardTypes =
  { ch :: Char
  , nea :: NonEmptyArray Int
  , list :: List String
  , set :: Set Int
  , map :: Map String Int
  , jsDate :: JSDate
  , instant :: Instant
  , dt :: DateTime
  , bytes :: Uint8Array
  }
checkWire :: forall a. Wire a => a -> a
checkWire x = x
checkJson :: forall a. PlainJson a => a -> a
checkJson x = x
stdWire :: StandardTypes -> StandardTypes
stdWire = checkWire
stdJson :: StandardTypes -> StandardTypes
stdJson = checkJson
