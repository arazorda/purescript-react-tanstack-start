-- | A page with only a `component`, so the browser loads it when it is first shown.
module Routes.About (route) where

import Prelude

import Data.Either (Either(..))
import Data.Tuple.Nested ((/\))
import Effect.Aff (launchAff_)
import Effect.Class (liftEffect)
import Functions.Notes (setDemoSessionCookie)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Events (handler_)
import React.Basic.Hooks (reactComponent, useState')
import React.Basic.Hooks as React
import TanStack.Router (CompiledRouteSpec, defaultRoute, defineRoute, linkWith, navigateTo, useNavigate)
import TanStack.Start (useServerFn)

route :: CompiledRouteSpec
route = defineRoute Routes.about defaultRoute
  { component = \_ -> reactComponent "AboutPage" \_ -> React.do
      signIn <- useServerFn setDemoSessionCookie
      navigate <- useNavigate
      msg /\ setMsg <- useState' ""
      let
        onDemoLogin = handler_ $ launchAff_ do
          res <- signIn { user: "Demo User" }
          case res of
            Right _ -> navigateTo navigate Routes.layoutAuthenticatedDashboard {}
            Left err -> liftEffect $ setMsg ("Sign-in failed: " <> show err)
      pure $ R.section
        { className: "card page-stack"
        , children:
            [ R.h1_ [ R.text "About PureScript + TanStack Start" ]
            , R.p
                { className: "prose"
                , children: [ R.text "Pages, loaders and server functions in PureScript, rendered on the server with React 19." ]
                }
            , R.div
                { className: "feature-grid"
                , children:
                    [ R.div
                        { className: "feature-item"
                        , children:
                            [ R.strong_ [ R.text "ServerM and ClientM" ]
                            , R.span_ [ R.text "Components can't run server code, and server code can't run browser code." ]
                            ]
                        }
                    , R.div
                        { className: "feature-item"
                        , children:
                            [ R.strong_ [ R.text "Wire" ]
                            , R.span_ [ R.text "Maybe, Either and Tuple keep their types between the server and the browser." ]
                            ]
                        }
                    , R.div
                        { className: "feature-item"
                        , children:
                            [ R.strong_ [ R.text "Lazy loading" ]
                            , R.span_ [ R.text "The browser loads this page when it is first shown." ]
                            ]
                        }
                    ]
                }
            , R.div
                { className: "actions-row"
                , children:
                    [ R.button
                        { type: "button"
                        , className: "btn btn-primary"
                        , onClick: onDemoLogin
                        , children: [ R.text "Demo Sign In -> Dashboard" ]
                        }
                    , linkWith Routes.index {} { className: "btn btn-secondary" } [ R.text "Back to Home" ]
                    ]
                }
            , if msg == "" then mempty else R.p { className: "status-banner", children: [ R.text msg ] }
            ]
        }
  }
