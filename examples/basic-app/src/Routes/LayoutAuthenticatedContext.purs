-- | Open-row route context exported by pathless layout `Routes.LayoutAuthenticated`.
-- | Automatically propagated by `Generated.Routes` into all child routes under
-- | `Routes/LayoutAuthenticated/`.
module Routes.LayoutAuthenticatedContext
  ( SessionUser
  , Context
  ) where

type SessionUser =
  { name :: String
  , role :: String
  }

type Context r = ( user :: SessionUser | r )
