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
import Functions.Notes (NotesPayload, addNoteForm, getNotes)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.DOM.Events (targetValue)
import React.Basic.Events (handler, handler_)
import React.Basic.Hooks (ReactComponent, reactComponent, useState')
import React.Basic.Hooks as React
import Routes.IndexSearch (Search)
import TanStack.Router (CompiledRouteSpec, LoadedRouteApi, RouteOutcome(..), defaultLifecycle, defineRouteWithSearch, invalidateRouter, linkWithProps, useLoaderData, useRouter, useSearch)
import TanStack.Start (callServerFn, formSubmit, serverFnToRouteOutcome, useFormServerFn)

mkIndexPage :: LoadedRouteApi "/" () Search () NotesPayload -> Effect (ReactComponent {})
mkIndexPage api = reactComponent "IndexPage" \_ -> React.do
  payload <- useLoaderData api
  search <- useSearch api
  router <- useRouter
  submitNote <- useFormServerFn addNoteForm
  title /\ setTitle <- useState' ""
  status /\ setStatus <- useState' ""
  let
    visibleNotes = case search.filter of
      Nothing -> payload.notes
      Just q -> Array.filter (\n -> contains (Pattern q) n.title) payload.notes

    featuredText = case payload.featured of
      Nothing -> "none"
      Just n -> n.title

    onSubmit = formSubmit \fields -> launchAff_ do
      res <- submitNote fields
      case res of
        Left err -> liftEffect $ setStatus ("Error: " <> show err)
        Right created -> do
          liftEffect do
            setTitle ""
            setStatus ("Added #" <> show created.id <> ": " <> created.title)
          invalidateRouter router
  pure $ R.div
    { className: "page-stack"
    , children:
        [ R.section
            { className: "hero"
            , children:
                [ R.span { className: "hero-eyebrow", children: [ R.text "100% PureScript · Zero JS/TS in src/" ] }
                , R.h1_ [ R.text "PureScript + TanStack Start" ]
                , R.p
                    { className: "hero-meta"
                    , children:
                        [ R.text
                            ( "Middleware tag: " <> payload.tag
                                <> " | Audit: " <> payload.audit
                                <> " | Server PID: " <> show payload.serverPid
                            )
                        ]
                    }
                ]
            }
        , R.p { className: "callout", children: [ R.text ("Featured: " <> featuredText) ] }
        , R.section
            { className: "card"
            , children:
                [ R.div
                    { className: "card-header"
                    , children:
                        [ R.h2 { className: "card-title", children: [ R.text ("Notes (" <> show (Array.length visibleNotes) <> ")") ] }
                        , R.button
                            { type: "button"
                            , className: "btn btn-secondary"
                            , onClick: handler_ (launchAff_ (invalidateRouter router))
                            , children: [ R.text "Refresh" ]
                            }
                        ]
                    }
                , case search.filter of
                    Nothing -> mempty
                    Just q -> R.div
                      { className: "filter-bar"
                      , children:
                          [ R.p_ [ R.text ("Filter active: " <> q) ]
                          , linkWithProps Routes.index {} { className: "btn btn-secondary" } [ R.text "Clear filter" ]
                          ]
                      }
                , R.ul
                    { className: "notes-list"
                    , children: map (\n -> R.li { key: show n.id, children: [ R.text n.title ] }) visibleNotes
                    }
                , R.form
                    { className: "note-form"
                    , onSubmit
                    , children:
                        [ R.input
                            { type: "text"
                            , name: "title"
                            , className: "text-input"
                            , value: title
                            , placeholder: "New note title..."
                            , onChange: handler targetValue \mVal ->
                                case mVal of
                                  Just v -> setTitle v
                                  Nothing -> pure unit
                            }
                        , R.button { type: "submit", className: "btn btn-primary", children: [ R.text "Add Note" ] }
                        ]
                    }
                , if status == "" then mempty else R.p { className: "status-banner", children: [ R.text status ] }
                ]
            }
        ]
    }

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
