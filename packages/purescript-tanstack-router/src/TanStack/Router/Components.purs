-- | TanStack Router's components.
module TanStack.Router.Components
  ( outlet
  , headContent
  , scripts
  , scriptOnce
  , clientOnly
  , await
  , ActiveOptions
  , ActiveOptionsProps
  , activeOptions
  , ActiveLinkProps
  , ActiveLinkPropsRow
  , activeLinkProps
  , LinkProps
  , link
  , linkWith
  ) where

import Prelude

import Data.Function.Uncurried (Fn2, runFn2)
import Foreign (Foreign)
import Foreign.Object (Object)
import Prim.Row (class Union)
import Prim.RowList (class RowToList)
import React.Basic (JSX, ReactComponent, element)
import React.Basic.DOM (TrustedHtml)
import React.Basic.DOM.Internal (CSS)
import React.Basic.Events (EventHandler)
import Record.Unsafe.Union (unsafeUnion)
import TanStack.Router.ClientM (ClientM)
import TanStack.Router.Route (class ExclusiveSearchOption, PreloadStrategy, RouteHandle, preloadStrategyToRaw, routeParseSearch, routePath, routeSerializeSearch)
import TanStack.Router.Serializable (class Wire, Deferred, WireValue, fromWire)
import Unsafe.Coerce (unsafeCoerce)

foreign import outlet :: JSX
foreign import headContent :: JSX
foreign import scripts :: JSX
foreign import scriptOnce_ :: TrustedHtml -> JSX

-- | Emit an inline `<script>` once during SSR that removes itself immediately after running
-- | (e.g. for no-flash theme initialization). Takes `TrustedHtml` to prevent `</script>` injection.
scriptOnce :: TrustedHtml -> JSX
scriptOnce = scriptOnce_

foreign import clientOnly_ :: { fallback :: JSX, render :: ClientM JSX } -> JSX
foreign import await_ :: forall a. { promise :: Deferred a, fallback :: JSX, decode :: WireValue -> a, children :: a -> JSX } -> JSX

-- | Show `fallback` on the server and until React has taken over the page, then `render`.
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

-- | Options controlling when a `Link` is considered active (`exact`, `includeSearch`, `includeHash`, `explicitUndefined`).
foreign import data ActiveOptions :: Type

type ActiveOptionsProps =
  ( exact :: Boolean
  , includeSearch :: Boolean
  , includeHash :: Boolean
  , explicitUndefined :: Boolean
  )

activeOptions
  :: forall r r_
   . Union r r_ ActiveOptionsProps
  => Record r
  -> ActiveOptions
activeOptions = unsafeCoerce

-- | Props applied when a `Link` is active (`activeProps`) or inactive (`inactiveProps`).
foreign import data ActiveLinkProps :: Type

type ActiveLinkPropsRow =
  ( className :: String
  , style :: CSS
  , id :: String
  , title :: String
  , _aria :: Object String
  , _data :: Object String
  )

activeLinkProps
  :: forall r r_
   . Union r r_ ActiveLinkPropsRow
  => Record r
  -> ActiveLinkProps
activeLinkProps = unsafeCoerce

foreign import linkComponent :: forall props. ReactComponent props

type LinkProps search =
  ( search :: search
  , updateSearch :: search -> search
  , className :: String
  , style :: CSS
  , activeProps :: ActiveLinkProps
  , inactiveProps :: ActiveLinkProps
  , activeOptions :: ActiveOptions
  , preload :: PreloadStrategy
  , preloadDelay :: Int
  , disabled :: Boolean
  , replace :: Boolean
  , resetScroll :: Boolean
  , hash :: String
  , hashScrollIntoView :: Boolean
  , viewTransition :: Boolean
  , reloadDocument :: Boolean
  , ignoreBlocker :: Boolean
  , target :: String
  , rel :: String
  , download :: String
  , id :: String
  , title :: String
  , role :: String
  , tabIndex :: Int
  , onClick :: EventHandler
  , _aria :: Object String
  , _data :: Object String
  )

-- | A link to a page.
link
  :: forall path params search ctx ownCtx ssr
   . RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Array JSX
  -> JSX
link handle params = linkWith handle params {}

-- | A link with any of `LinkProps`, such as `search`, `activeOptions`, `className`, or `_aria`.
linkWith
  :: forall path params search ctx ownCtx ssr props props_ propsList
   . Union props props_ (LinkProps search)
  => RowToList props propsList
  => ExclusiveSearchOption propsList
  => RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Record props
  -> Array JSX
  -> JSX
linkWith handle params props children = element linkComponent $ runFn2 linkProps_
  { parseSearch: routeParseSearch handle
  , serializeSearch: routeSerializeSearch handle
  , preload: preloadStrategyToRaw
  }
  (unsafeUnion { to: routePath handle, params, children } props)

foreign import linkProps_
  :: forall search props
   . Fn2
       { parseSearch :: Foreign -> search
       , serializeSearch :: search -> Foreign
       , preload :: PreloadStrategy -> Foreign
       }
       props
       props
