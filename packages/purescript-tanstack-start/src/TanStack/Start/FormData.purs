-- | Reads form fields and connects React forms to form server functions.
module TanStack.Start.FormData
  ( module Web.XHR.FormData
  , FormSnapshot
  , snapshotFormData
  , newFormData
  , appendFormField
  , appendFormFile
  , setFormField
  , hasFormField
  , readFormField
  , readFormFields
  , readFormFile
  , readFormFiles
  , formSubmit
  , UseFormStatus
  , useFormStatus
  ) where

import Prelude

import Data.Array (head)
import Data.Function.Uncurried (Fn2, runFn2)
import Data.Maybe (Maybe(..))
import Effect (Effect)
import Effect.Uncurried (EffectFn1, runEffectFn1)
import React.Basic.DOM.Events (preventDefault)
import React.Basic.DOM.Form (FormStatus, unsafeUseFormStatus)
import React.Basic.Events (EventHandler, SyntheticEvent, handler, unsafeEventFn)
import React.Basic.Hooks (Hook, unsafeHook)
import Web.File.File (File)
import Web.File.File as File
import Web.XHR.FormData (EntryName(..), FileName(..), FormData)
import Web.XHR.FormData as XHRFormData

-- | Create an empty `FormData`.
newFormData :: Effect FormData
newFormData = XHRFormData.new

-- | Append a text field to `FormData`.
appendFormField :: String -> String -> FormData -> Effect Unit
appendFormField name value fd = XHRFormData.append (EntryName name) value fd

-- | Append a `File` field to `FormData`, preserving its filename.
appendFormFile :: String -> File -> FormData -> Effect Unit
appendFormFile name file fd = XHRFormData.appendBlob (EntryName name) (File.toBlob file) (Just (FileName (File.name file))) fd

-- | Set (replacing any existing values of) a text field on `FormData`.
setFormField :: String -> String -> FormData -> Effect Unit
setFormField name value fd = XHRFormData.set (EntryName name) value fd

-- | Check whether `FormData` contains a field with the given name.
hasFormField :: String -> FormData -> Effect Boolean
hasFormField name fd = XHRFormData.has (EntryName name) fd

-- | Immutable view of a submission. Later edits to the live form are invisible.
foreign import data FormSnapshot :: Type

snapshotFormData :: FormData -> Effect FormSnapshot
snapshotFormData = runEffectFn1 snapshotFormData_

foreign import snapshotFormData_ :: EffectFn1 FormData FormSnapshot

-- | The first text value of a field.
readFormField :: String -> FormSnapshot -> Maybe String
readFormField name = head <<< readFormFields name

-- | Every text value of a field, for example from checkboxes that share a name.
readFormFields :: String -> FormSnapshot -> Array String
readFormFields = runFn2 readFormFields_

-- | The first file of a field, or `Nothing` if the user didn't choose one.
readFormFile :: String -> FormSnapshot -> Maybe File
readFormFile name = head <<< readFormFiles name

readFormFiles :: String -> FormSnapshot -> Array File
readFormFiles = runFn2 readFormFiles_

-- | Use as a form's `onSubmit`. It stops the page load and passes on the form's fields.
-- |
-- | `React.Basic.DOM.Form.formActionAff` also accepts a form server function, but React
-- | clears the form's uncontrolled fields after every action, even a failed one.
formSubmit :: (FormData -> Effect Unit) -> EventHandler
formSubmit = handler (preventDefault >>> unsafeEventFn submittedForm_)

foreign import data UseFormStatus :: Type -> Type

-- | The state of the form action around this component.
useFormStatus :: Hook UseFormStatus FormStatus
useFormStatus = unsafeHook unsafeUseFormStatus

foreign import readFormFields_ :: Fn2 String FormSnapshot (Array String)
foreign import readFormFiles_ :: Fn2 String FormSnapshot (Array File)
foreign import submittedForm_ :: SyntheticEvent -> FormData
