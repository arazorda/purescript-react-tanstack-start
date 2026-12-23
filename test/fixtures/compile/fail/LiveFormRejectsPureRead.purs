module LiveFormRejectsPureRead where

import Prelude

import Data.Maybe (Maybe)
import TanStack.Start (FormData, readFormField)
bad :: FormData -> Maybe String
bad = readFormField "title"
