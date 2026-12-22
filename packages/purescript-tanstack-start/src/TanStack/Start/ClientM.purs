-- | The same `ClientM` as in `TanStack.Router`.
module TanStack.Start.ClientM
  ( module ClientM
  ) where

import TanStack.Router.ClientM (ClientM, mkClientM) as ClientM
