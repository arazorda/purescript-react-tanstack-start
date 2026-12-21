-- | Re-export of the unified zero-cost `ClientM` monad from `TanStack.Router.ClientM`.
module TanStack.Start.ClientM
  ( module ClientM
  ) where

import TanStack.Router.ClientM (ClientM, mkClientM, runClientM) as ClientM
