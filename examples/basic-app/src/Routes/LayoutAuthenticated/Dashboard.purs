-- | Protected child route (`/dashboard`, TanStack ID `/_authenticated/dashboard`).
-- | Automatically inherits `user :: SessionUser` context from `Routes.LayoutAuthenticated`.
-- | Also demonstrates hydration-safe `<ClientOnly>` (`ClientM`) and `VITE_*` symbol-checked env.
module Routes.LayoutAuthenticated.Dashboard (route) where

import Prelude

import Data.Maybe (Maybe(..), fromMaybe)
import Foreign.Object as Object
import Effect.Class (liftEffect)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent)
import React.Basic.Hooks as React
import TanStack.Router (CompiledRouteSpec, RouteOutcome(..), clientOnly, defaultRoute, defineRoute, useRouteContext)
import TanStack.Start (RequestMiddleware, continue, createRequestMiddleware, getPublicEnv, setResponseHeader, singleRequestMiddleware, withServerMiddleware)
import Type.Proxy (Proxy(..))

dashboardHeaderMiddleware :: RequestMiddleware () ()
dashboardHeaderMiddleware =
  createRequestMiddleware
    { server: \{ next } -> do
        setResponseHeader "x-dashboard-mw" "active"
        continue (next {})
    }

route :: CompiledRouteSpec
route = withServerMiddleware (singleRequestMiddleware dashboardHeaderMiddleware) $ defineRoute Routes.layoutAuthenticatedDashboard defaultRoute
  { component = \api -> reactComponent "DashboardPage" \_ -> React.do
      ctx <- useRouteContext api
      pure $ R.div
        { className: "card page-stack"
        , children:
            [ R.h1_ [ R.text ("Dashboard for " <> ctx.user.name) ]
            , R.p
                { className: "prose"
                , children: [ R.text "This route statically inherits user context from LayoutAuthenticated without duplicating auth checks." ]
                }
            , R.div
                { className: "callout callout-info"
                , children:
                    [ clientOnly
                        { fallback: R.span_ [ R.text "Client widget loading..." ]
                        , render: do
                            mApp <- liftEffect $ getPublicEnv (Proxy :: Proxy "VITE_APP_NAME")
                            pure $ R.span_ [ R.text ("Client app: " <> fromMaybe "basic-app" mApp) ]
                        }
                    ]
                }
            ]
        }
  , beforeLoad = Just \{ context } -> pure case context.user.role of
      Just "member" -> Ok unit
      _ -> NotFound
  , headers = Just \_ -> Object.singleton "Cache-Control" "private, no-store"
  }
