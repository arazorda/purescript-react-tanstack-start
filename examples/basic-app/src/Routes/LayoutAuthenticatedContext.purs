-- | Open-row route context exported by pathless layout `Routes.LayoutAuthenticated`.
-- | Automatically propagated by `Generated.Routes` into all child routes under
-- | `Routes/LayoutAuthenticated/`.
module Routes.LayoutAuthenticatedContext
  ( SessionUser
  , Context
  ) where

import Data.Maybe (Maybe)

type SessionUser =
  { name :: String
  , role :: Maybe String
  }

type Context r = ( user :: SessionUser | r )
