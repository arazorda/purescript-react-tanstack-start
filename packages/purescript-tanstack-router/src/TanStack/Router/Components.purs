-- | Type-safe React components for TanStack Router (`Outlet`, `HeadContent`, `Scripts`,
-- | `Link`, hydration-safe `ClientOnly`, and streaming SSR `Await`).
module TanStack.Router.Components
  ( outlet
  , headContent
  , scripts
  , clientOnly
  , await
  , LinkProps
  , link
  , linkWith
  ) where

import Prelude

import Data.Function.Uncurried (Fn2, runFn2)
import Prim.Row (class Union)
import React.Basic (JSX, ReactComponent, element)
import React.Basic.DOM.Internal (CSS)
import Record.Unsafe.Union (unsafeUnion)
import TanStack.Router.ClientM (ClientM)
import TanStack.Router.Route (PreloadStrategy, RouteHandle, preloadStrategyToRaw, routePath, routeSerializeSearch)
import TanStack.Router.Serializable (class Wire, Deferred, WireValue, fromWire)

foreign import outlet :: JSX
foreign import headContent :: JSX
foreign import scripts :: JSX

foreign import clientOnly_ :: { fallback :: JSX, render :: ClientM JSX } -> JSX
foreign import await_ :: forall a. { promise :: Deferred a, fallback :: JSX, decode :: WireValue -> a, children :: a -> JSX } -> JSX

-- | Render browser-only UI safely after client hydration (`@tanstack/react-router`'s `<ClientOnly>`).
-- | `render` executes in `ClientM`, preventing SSR crashes and React hydration mismatches
-- | from `window`, `localStorage`, local timezones, or `Math.random()`.
clientOnly :: { fallback :: JSX, render :: ClientM JSX } -> JSX
clientOnly = clientOnly_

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

type LinkProps search =
  ( search :: search
  , className :: String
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

-- | A link to a page.
link
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
  -> Record params
  -> Array JSX
  -> JSX
link handle params = linkWith handle params {}

-- | A link with any of `LinkProps`, such as `search` and `className`.
linkWith
  :: forall path params search ctx ssr props props_
   . Union props props_ (LinkProps search)
  => RouteHandle path params search ctx ssr
  -> Record params
  -> Record props
  -> Array JSX
  -> JSX
linkWith handle params props children = element linkComponent $ runFn2 linkProps_
  { search: routeSerializeSearch handle, preload: preloadStrategyToRaw }
  (unsafeUnion { to: routePath handle, params, children } props)

foreign import linkProps_ :: forall encoders props. Fn2 encoders props props
