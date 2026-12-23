module FormSnapshots where

import Prelude

import Data.Maybe (Maybe)
import Effect (Effect)
import TanStack.Start (FormData, FormSnapshot, readFormField, snapshotFormData)
readTitle :: FormSnapshot -> Maybe String
readTitle = readFormField "title"
snapshotTitle :: FormData -> Effect (Maybe String)
snapshotTitle fd = readTitle <$> snapshotFormData fd
