module Routes.Index (route) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Tuple.Nested ((/\))
import Effect.Aff (launchAff_)
import Effect.Class (liftEffect)
import Effect.Unsafe (unsafePerformEffect)
import Functions.Notes (NotesPayload, addNote, getNotes)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.DOM.Events (preventDefault, targetValue)
import React.Basic.Events (handler, handler_)
import React.Basic.Hooks (ReactComponent, reactComponent, useState')
import React.Basic.Hooks as React
import TanStack.Router (CompiledRouteSpec, RouteApi, RouteOutcome(..), defineRoute, invalidateRouter, useLoaderData, useRouter)
import TanStack.Start (callServerFn, callServerFnWith)

mkIndexPage :: RouteApi "/" () Unit NotesPayload -> ReactComponent {}
mkIndexPage api = unsafePerformEffect $ reactComponent "IndexPage" \_ -> React.do
  payload <- useLoaderData api
  router <- useRouter
  title /\ setTitle <- useState' ""
  status /\ setStatus <- useState' ""
  let
    onSubmit = handler preventDefault \_ -> launchAff_ do
      res <- callServerFnWith addNote { title }
      case res of
        Left err -> liftEffect $ setStatus ("Error: " <> show err)
        Right created -> do
          liftEffect do
            setTitle ""
            setStatus ("Added #" <> show created.id <> ": " <> created.title)
          invalidateRouter router
  pure $ R.div_
    [ R.h1_ [ R.text "PureScript + TanStack Start" ]
    , R.p_ [ R.text ("Middleware tag: " <> payload.tag <> " | Server PID: " <> show payload.serverPid) ]
    , R.ul_ $ map (\n -> R.li { key: show n.id, children: [ R.text n.title ] }) payload.notes
    , R.form
        { onSubmit
        , children:
            [ R.input
                { type: "text"
                , value: title
                , placeholder: "New note title..."
                , onChange: handler targetValue \mVal ->
                    case mVal of
                      Just v -> setTitle v
                      Nothing -> pure unit
                }
            , R.button { type: "submit", children: [ R.text "Add Note" ] }
            ]
        }
    , if status == "" then mempty else R.p_ [ R.text status ]
    , R.button { type: "button", onClick: handler_ (launchAff_ (invalidateRouter router)), children: [ R.text "Refresh" ] }
    ]

route :: CompiledRouteSpec
route = defineRoute Routes.index
  { component: mkIndexPage
  , loader: \_ -> do
      res <- callServerFn getNotes
      pure case res of
        Right payload -> Ok payload
        Left _ -> NotFound
  , beforeLoad: Nothing
  , head: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }
