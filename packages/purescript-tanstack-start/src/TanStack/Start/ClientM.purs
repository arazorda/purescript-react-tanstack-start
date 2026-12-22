-- | The same `ClientM` and `ClientAffM` as in `TanStack.Router`.
module TanStack.Start.ClientM
  ( module ClientM
  ) where

import TanStack.Router.ClientM (ClientAffM, ClientM, liftClientM, mkClientAffM, mkClientM) as ClientM
