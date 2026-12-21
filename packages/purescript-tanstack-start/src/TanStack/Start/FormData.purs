-- | Type-safe Web `FormData` wrapper for POST-only server functions and API routes.
module TanStack.Start.FormData
  ( FormData
  , newFormData
  , appendFormField
  , setFormField
  , readFormField
  , readAllFormFields
  , hasFormField
  ) where

import Prelude

import Data.Function.Uncurried (Fn2, runFn2)
import Data.Maybe (Maybe)
import Data.Nullable (Nullable, toMaybe)
import Effect (Effect)
import Effect.Uncurried (EffectFn3, runEffectFn3)

foreign import data FormData :: Type

newFormData :: Effect FormData
newFormData = newFormData_

appendFormField :: String -> String -> FormData -> Effect Unit
appendFormField name value fd = runEffectFn3 appendFormField_ name value fd

setFormField :: String -> String -> FormData -> Effect Unit
setFormField name value fd = runEffectFn3 setFormField_ name value fd

-- | Purely read a string field from `FormData` (returns `Nothing` if absent or non-string).
readFormField :: String -> FormData -> Maybe String
readFormField name fd = toMaybe (runFn2 readFormField_ name fd)

-- | Read all string values for a multi-value field name.
readAllFormFields :: String -> FormData -> Array String
readAllFormFields name fd = runFn2 readAllFormFields_ name fd

hasFormField :: String -> FormData -> Boolean
hasFormField name fd = runFn2 hasFormField_ name fd

foreign import newFormData_ :: Effect FormData
foreign import appendFormField_ :: EffectFn3 String String FormData Unit
foreign import setFormField_ :: EffectFn3 String String FormData Unit
foreign import readFormField_ :: Fn2 String FormData (Nullable String)
foreign import readAllFormFields_ :: Fn2 String FormData (Array String)
foreign import hasFormField_ :: Fn2 String FormData Boolean
