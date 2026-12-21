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
import TanStack.Router (CompiledRouteSpec, RouteOutcome(..), clientOnly, defaultStaticLifecycle, defineStaticRoute, useRouteContext)
import TanStack.Start (getPublicEnv)
import Type.Proxy (Proxy(..))

route :: CompiledRouteSpec
route = defineStaticRoute Routes.layoutAuthenticatedDashboard
  { component: \api -> reactComponent "DashboardPage" \_ -> React.do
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
  , lifecycle: defaultStaticLifecycle
      { beforeLoad = Just \{ context } -> pure case context.user.role of
          Just "member" -> Ok unit
          _ -> NotFound
      , headers = Just \_ -> Object.singleton "Cache-Control" "private, no-store"
      }
  }
