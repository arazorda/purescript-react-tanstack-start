module Routes.Index (route) where

import Prelude

import Data.Array as Array
import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.String (Pattern(..), contains)
import Data.Tuple.Nested ((/\))
import Effect (Effect)
import Effect.Aff (launchAff_)
import Effect.Class (liftEffect)
import Functions.Notes (NotesPayload, addNote, getNotes)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.DOM.Events (preventDefault, targetValue)
import React.Basic.Events (handler, handler_)
import React.Basic.Hooks (ReactComponent, reactComponent, useState')
import React.Basic.Hooks as React
import Routes.IndexSearch (Search)
import TanStack.Router (CompiledRouteSpec, LoadedRouteApi, RouteOutcome(..), defaultLifecycle, defineRouteWithSearch, invalidateRouter, useLoaderData, useRouter, useSearch)
import TanStack.Start (callServerFn, serverFnToRouteOutcome, useServerFn)

mkIndexPage :: LoadedRouteApi "/" () Search () NotesPayload -> Effect (ReactComponent {})
mkIndexPage api = reactComponent "IndexPage" \_ -> React.do
  payload <- useLoaderData api
  search <- useSearch api
  router <- useRouter
  submitNote <- useServerFn addNote
  title /\ setTitle <- useState' ""
  status /\ setStatus <- useState' ""
  let
    visibleNotes = case search.filter of
      Nothing -> payload.notes
      Just q -> Array.filter (\n -> contains (Pattern q) n.title) payload.notes

    featuredText = case payload.featured of
      Nothing -> "none"
      Just n -> n.title

    onSubmit = handler preventDefault \_ -> launchAff_ do
      res <- submitNote { title }
      case res of
        Left err -> liftEffect $ setStatus ("Error: " <> show err)
        Right created -> do
          liftEffect do
            setTitle ""
            setStatus ("Added #" <> show created.id <> ": " <> created.title)
          invalidateRouter router
  pure $ R.div_
    [ R.h1_ [ R.text "PureScript + TanStack Start" ]
    , R.p_
        [ R.text
            ( "Middleware tag: " <> payload.tag
                <> " | Audit: " <> payload.audit
                <> " | Server PID: " <> show payload.serverPid
            )
        ]
    , R.p_ [ R.text ("Featured: " <> featuredText) ]
    , case search.filter of
        Nothing -> mempty
        Just q -> R.p_ [ R.text ("Filter active: " <> q) ]
    , R.ul_ $ map (\n -> R.li { key: show n.id, children: [ R.text n.title ] }) visibleNotes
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
route = defineRouteWithSearch Routes.index
  { component: mkIndexPage
  -- Precision `loaderDeps`: notes are filtered client-side & during render,
  -- so changing `?filter=` never invalidates or re-runs `getNotes`!
  , loaderDeps: const unit
  , loader: \_ -> do
      res <- callServerFn getNotes
      pure case serverFnToRouteOutcome res of
        Right outcome -> outcome
        Left _ -> NotFound
  , lifecycle: defaultLifecycle
  }
