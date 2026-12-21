-- | Type-safe React components for TanStack Router (`Outlet`, `HeadContent`, `Scripts`, `Link`).
module TanStack.Router.Components
  ( outlet
  , headContent
  , scripts
  , PreloadStrategy(..)
  , preloadStrategyToRaw
  , LinkExtraProps
  , link
  , linkWithProps
  , linkWithSearch
  , linkWithSearchAndProps
  ) where

import Prelude

import Prim.Row (class Union)
import React.Basic (JSX, ReactComponent, element)
import React.Basic.DOM.Internal (CSS)
import Record.Unsafe.Union (unsafeUnion)
import TanStack.Router.Route (RouteHandle, routePath, routeSerializeSearch)
import Unsafe.Coerce (unsafeCoerce)

foreign import outlet :: JSX
foreign import headContent :: JSX
foreign import scripts :: JSX

foreign import linkComponent :: forall props. ReactComponent props

-- | Exhaustive preload strategy ADT (invalid string preload values are unrepresentable).
data PreloadStrategy
  = PreloadIntent
  | PreloadViewport
  | PreloadRender
  | PreloadFalse

derive instance Eq PreloadStrategy

preloadStrategyToRaw :: PreloadStrategy -> forall a. a
preloadStrategyToRaw = case _ of
  PreloadIntent -> unsafeCoerce "intent"
  PreloadViewport -> unsafeCoerce "viewport"
  PreloadRender -> unsafeCoerce "render"
  PreloadFalse -> unsafeCoerce false

type LinkExtraProps =
  ( className :: String
  , style :: CSS
  , activeProps :: { className :: String }
  , inactiveProps :: { className :: String }
  , preload :: PreloadStrategy
  , replace :: Boolean
  , resetScroll :: Boolean
  , hash :: String
  , target :: String
  , rel :: String
  )

normalizeLinkAttrs :: forall r. Record r -> Record r
normalizeLinkAttrs attrs = normalizeLinkAttrs_ preloadStrategyToRaw attrs

foreign import normalizeLinkAttrs_ :: forall r. (PreloadStrategy -> ForeignVal) -> Record r -> Record r
foreign import data ForeignVal :: Type

-- | Render a type-safe `<Link>` to a known route with its exact required params.
link
  :: forall path params search
   . RouteHandle path params search
  -> Record params
  -> Array JSX
  -> JSX
link handle params children =
  element linkComponent
    { to: routePath handle
    , params
    , children
    }

-- | Render a type-safe `<Link>` with extra styling/preload props.
linkWithProps
  :: forall path params search attrs attrs_
   . Union attrs attrs_ LinkExtraProps
  => RouteHandle path params search
  -> Record params
  -> Record attrs
  -> Array JSX
  -> JSX
linkWithProps handle params attrs children =
  element linkComponent $
    unsafeUnion
      { to: routePath handle
      , params
      , children
      }
      (unsafeCoerce (normalizeLinkAttrs attrs))

-- | Render a type-safe `<Link>` with both required params and cleanly serialized URL search state.
linkWithSearch
  :: forall path params search
   . RouteHandle path params search
  -> Record params
  -> search
  -> Array JSX
  -> JSX
linkWithSearch handle params search children =
  element linkComponent
    { to: routePath handle
    , params
    , search: routeSerializeSearch handle search
    , children
    }

-- | Render a type-safe `<Link>` with params, search state, and extra styling/preload props.
linkWithSearchAndProps
  :: forall path params search attrs attrs_
   . Union attrs attrs_ LinkExtraProps
  => RouteHandle path params search
  -> Record params
  -> search
  -> Record attrs
  -> Array JSX
  -> JSX
linkWithSearchAndProps handle params search attrs children =
  element linkComponent $
    unsafeUnion
      { to: routePath handle
      , params
      , search: routeSerializeSearch handle search
      , children
      }
      (unsafeCoerce (normalizeLinkAttrs attrs))
