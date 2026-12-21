-- | Type-safe React components for TanStack Router (`Outlet`, `HeadContent`, `Scripts`,
-- | `Link`, hydration-safe `ClientOnly`, and streaming SSR `Await`).
module TanStack.Router.Components
  ( outlet
  , headContent
  , scripts
  , clientOnly
  , await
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
import TanStack.Router.ClientM (ClientM, runClientM)
import TanStack.Router.Route (PreloadStrategy, RouteHandle, preloadStrategyToRaw, routePath, routeSerializeSearch)
import TanStack.Router.Serializable (class Wire, Deferred, WireValue, fromWire)
import Unsafe.Coerce (unsafeCoerce)

foreign import outlet :: JSX
foreign import headContent :: JSX
foreign import scripts :: JSX

foreign import clientOnly_ :: { fallback :: JSX, render :: ClientM JSX -> JSX } -> JSX
foreign import await_ :: forall a. { promise :: Deferred a, fallback :: JSX, decode :: WireValue -> a, children :: a -> JSX } -> JSX

-- | Render browser-only UI safely after client hydration (`@tanstack/react-router`'s `<ClientOnly>`).
-- | `render` executes in `ClientM`, preventing SSR crashes and React hydration mismatches
-- | from `window`, `localStorage`, local timezones, or `Math.random()`.
clientOnly :: { fallback :: JSX, render :: ClientM JSX } -> JSX
clientOnly { fallback, render } =
  clientOnly_ { fallback, render: \_ -> runClientRender_ (runClientM render) }

foreign import runClientRender_ :: forall eff. eff -> JSX

-- | Render a streaming `Deferred a` promise inside React 19 `<Suspense>` (`<Await>`).
-- | Automatically decodes `WireValue` into `a` without re-wrapping the hydrated promise.
await
  :: forall a
   . Wire a
  => { promise :: Deferred a
     , fallback :: JSX
     , children :: a -> JSX
     }
  -> JSX
await cfg = await_
  { promise: cfg.promise
  , fallback: cfg.fallback
  , decode: fromWire
  , children: cfg.children
  }

foreign import linkComponent :: forall props. ReactComponent props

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
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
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
  :: forall path params search ctx ssr attrs attrs_
   . Union attrs attrs_ LinkExtraProps
  => RouteHandle path params search ctx ssr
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
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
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
  :: forall path params search ctx ssr attrs attrs_
   . Union attrs attrs_ LinkExtraProps
  => RouteHandle path params search ctx ssr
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
