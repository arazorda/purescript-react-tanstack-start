module ClientOnServer where

import Prelude

import Effect.Class (liftEffect)
import TanStack.Router.ClientM (ClientM, runClientM)
import TanStack.Start (ServerM)
bad :: forall a. ClientM a -> ServerM a
bad = liftEffect <<< runClientM
