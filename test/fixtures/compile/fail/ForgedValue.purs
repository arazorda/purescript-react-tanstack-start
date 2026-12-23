module ForgedValue where

import Prelude

import TanStack.Router (fromWire, toWire)
bad = fromWire <<< toWire :: Int -> String
