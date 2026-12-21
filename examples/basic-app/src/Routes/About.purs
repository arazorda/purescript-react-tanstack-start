-- | Pure static route with zero critical hooks -> automatically 100% lazy code-split
-- | into its own `about-*.js` client chunk (zero bytes in `index-*.js`).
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
import TanStack.Router (CompiledRouteSpec, defaultStaticLifecycle, defineStaticRoute, linkWithProps, navigateTo, useNavigate)
import TanStack.Start (useServerFn)

route :: CompiledRouteSpec
route = defineStaticRoute Routes.about
  { component: \_ -> reactComponent "AboutPage" \_ -> React.do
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
                , children: [ R.text "End-to-end compile-time safety with React 19 SSR and true lazy code-splitting." ]
                }
            , R.div
                { className: "feature-grid"
                , children:
                    [ R.div
                        { className: "feature-item"
                        , children:
                            [ R.strong_ [ R.text "ServerM / ClientM Isolation" ]
                            , R.span_ [ R.text "Server secrets and Node APIs are statically unreachable from client components." ]
                            ]
                        }
                    , R.div
                        { className: "feature-item"
                        , children:
                            [ R.strong_ [ R.text "Lossless Wire ADTs" ]
                            , R.span_ [ R.text "O(1) identity fast path for plain records; minification-safe Maybe, Either, and Tuple." ]
                            ]
                        }
                    , R.div
                        { className: "feature-item"
                        , children:
                            [ R.strong_ [ R.text "True Lazy Splitting" ]
                            , R.span_ [ R.text "Pure static routes and *View.purs split UI chunks out of the main entry bundle." ]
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
                    , linkWithProps Routes.index {} { className: "btn btn-secondary" } [ R.text "Back to Home" ]
                    ]
                }
            , if msg == "" then mempty else R.p { className: "status-banner", children: [ R.text msg ] }
            ]
        }
  , lifecycle: defaultStaticLifecycle
  }
