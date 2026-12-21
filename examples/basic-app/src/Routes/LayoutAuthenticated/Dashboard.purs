-- | Protected child route (`/dashboard`, TanStack ID `/_authenticated/dashboard`).
-- | Automatically inherits `user :: SessionUser` context from `Routes.LayoutAuthenticated`.
-- | Also demonstrates hydration-safe `<ClientOnly>` (`ClientM`) and `VITE_*` symbol-checked env.
module Routes.LayoutAuthenticated.Dashboard (route) where

import Prelude

import Data.Maybe (fromMaybe)
import Effect.Class (liftEffect)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent)
import React.Basic.Hooks as React
import TanStack.Router (CompiledRouteSpec, clientOnly, defaultStaticLifecycle, defineStaticRoute, useRouteContext)
import TanStack.Start (getPublicEnv)
import Type.Proxy (Proxy(..))

route :: CompiledRouteSpec
route = defineStaticRoute Routes.layoutAuthenticatedDashboard
  { component: \api -> reactComponent "DashboardPage" \_ -> React.do
      ctx <- useRouteContext api
      pure $ R.div_
        [ R.h1_ [ R.text ("Dashboard for " <> ctx.user.name) ]
        , clientOnly
            { fallback: R.span_ [ R.text "Client widget loading..." ]
            , render: do
                mApp <- liftEffect $ getPublicEnv (Proxy :: Proxy "VITE_APP_NAME")
                pure $ R.span_ [ R.text ("Client app: " <> fromMaybe "basic-app" mApp) ]
            }
        ]
  , lifecycle: defaultStaticLifecycle
  }
