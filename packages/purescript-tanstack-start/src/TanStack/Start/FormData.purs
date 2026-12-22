-- | Reads form fields and connects React forms to form server functions.
module TanStack.Start.FormData
  ( module Web.XHR.FormData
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
import Data.Maybe (Maybe)
import Effect (Effect)
import React.Basic.DOM.Events (preventDefault)
import React.Basic.DOM.Form (FormStatus, unsafeUseFormStatus)
import React.Basic.Events (EventHandler, SyntheticEvent, handler, unsafeEventFn)
import React.Basic.Hooks (Hook, unsafeHook)
import Web.File.File (File)
import Web.XHR.FormData (FormData)

-- | The first text value of a field.
readFormField :: String -> FormData -> Maybe String
readFormField name = head <<< readFormFields name

-- | Every text value of a field, for example from checkboxes that share a name.
readFormFields :: String -> FormData -> Array String
readFormFields = runFn2 readFormFields_

-- | The first file of a field, or `Nothing` if the user didn't choose one.
readFormFile :: String -> FormData -> Maybe File
readFormFile name = head <<< readFormFiles name

readFormFiles :: String -> FormData -> Array File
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

foreign import readFormFields_ :: Fn2 String FormData (Array String)
foreign import readFormFiles_ :: Fn2 String FormData (Array File)
foreign import submittedForm_ :: SyntheticEvent -> FormData
