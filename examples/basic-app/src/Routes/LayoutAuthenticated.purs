-- | Pathless authentication layout (`_authenticated.tsx`).
-- | `defineLayoutRoute` statically forces `beforeLoad` to return `Record (Context ())`,
-- | guaranteeing every child route under `Routes/LayoutAuthenticated/` has `context.user`.
module Routes.LayoutAuthenticated (route) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..), fromMaybe)
import Functions.Notes (getCurrentSession)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent)
import React.Basic.Hooks as React
import TanStack.Router (CompiledRouteSpec, RouteOutcome(..), defineLayoutRoute, outlet, redirectTo, useRouteContext)
import TanStack.Start (callServerFn)

route :: CompiledRouteSpec
route = defineLayoutRoute Routes.layoutAuthenticated
  { beforeLoad: \_ -> do
      res <- callServerFn getCurrentSession
      pure case res of
        Right (Just user) -> Ok { user }
        _ -> Redirect (redirectTo Routes.about {})
  , component: \api -> reactComponent "AuthenticatedLayout" \_ -> React.do
      ctx <- useRouteContext api
      pure $ R.section
        { className: "page-stack"
        , children:
            [ R.div
                { className: "auth-banner"
                , children:
                    [ R.p_ [ R.text ("Signed in as: " <> ctx.user.name <> " (" <> fromMaybe "guest" ctx.user.role <> ")") ]
                    , R.span { className: "badge", children: [ R.text "Pathless Layout Context" ] }
                    ]
                }
            , outlet
            ]
        }
  , head: Nothing
  , headers: Nothing
  , pendingComponent: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }
