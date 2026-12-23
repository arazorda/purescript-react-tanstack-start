-- | TanStack Router's hooks. Inside a route, pass the `RouteApi` that its component gets. To
-- | read another route that may not be on the page, use the `useOptional*From` hooks.
module TanStack.Router.Hooks
  ( UseParams
  , useParams
  , UseOptionalParams
  , useOptionalParamsFrom
  , UseSearch
  , useSearch
  , UseOptionalSearch
  , useOptionalSearchFrom
  , useOptionalSearchFromLayout
  , useOptionalSearchFromRoot
  , UseRouteContext
  , useRouteContext
  , UseOptionalRouteContext
  , useOptionalRouteContextFrom
  , useOptionalRouteContextFromLayout
  , useOptionalRouteContextFromRoot
  , UseLoaderData
  , useLoaderData
  , Navigate
  , NavigateOptions
  , UseNavigate
  , useNavigate
  , navigateTo
  , navigateWith
  , module LocationReexport
  , UseLocation
  , useLocation
  , RouterStatus(..)
  , RouterStatusSnapshot
  , UseRouterState
  , useRouterState
  , BlockerState(..)
  , BlockerConfig
  , UseBlocker
  , useBlocker
  , MatchRoute
  , UseMatchRoute
  , useMatchRoute
  , matchRoute
  , matchRouteFuzzy
  , matchRouteAny
  , matchRouteFuzzyAny
  , UseLocalization
  , useLocalization
  , useLocale
  , UseCanGoBack
  , useCanGoBack
  , UseHydrated
  , useHydrated
  , RouterInstance
  , InvalidateOptions
  , PreloadOptions
  , UseRouter
  , useRouter
  , invalidateRouter
  , invalidateRouterWith
  , historyBack
  , historyForward
  , historyGo
  , preloadRoute
  , preloadRouteWith
  , clearCache
  ) where

import Prelude

import Control.Promise (Promise)
import TanStack.Router.Promise (toAffE)
import Data.Function.Uncurried (Fn2, runFn2)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Uncurried (EffectFn1, EffectFn2, EffectFn3, runEffectFn1, runEffectFn2, runEffectFn3)
import Foreign (Foreign)
import Prim.Row (class Nub, class Union)
import Prim.RowList (class RowToList)
import React.Basic.Hooks (Hook, unsafeHook)
import Record.Unsafe.Union (unsafeUnion)
import TanStack.Router.Locale (Locales, Localization, RawLocalization, localeOf, localizationFromRaw)
import TanStack.Router.Route (class ExclusiveSearchOption, LayoutHandle, Location, RootHandle, RouteApi, RouteHandle, decodeLoaderWire, layoutId, layoutParseSearch, rootParseSearch, routeApiId, routeApiParseSearch, routeId, routeParseSearch, routePath, routeSerializeSearch)
import TanStack.Router.Route (Location) as LocationReexport
import TanStack.Router.Serializable (class Wire, WireValue, fromWire)

foreign import data UseParams :: Type -> Type

-- | Read the exact typed path parameters bound to this route's API handle.
useParams
  :: forall path params search ctx loaderData
   . RouteApi path params search ctx loaderData
  -> Hook UseParams (Record params)
useParams api = unsafeHook (runEffectFn1 useParams_ (routeApiId api))

foreign import useParams_ :: forall params. EffectFn1 String (Record params)

foreign import data UseOptionalParams :: Type -> Type

-- | Safely read path parameters from another route handle (returns `Nothing` if not matched).
useOptionalParamsFrom
  :: forall path params search ctx ownCtx ssr
   . RouteHandle path params search ctx ownCtx ssr
  -> Hook UseOptionalParams (Maybe (Record params))
useOptionalParamsFrom handle =
  unsafeHook (runEffectFn3 useOptionalParams_ Nothing Just (routeId handle))

foreign import useOptionalParams_
  :: forall params
   . EffectFn3 (Maybe (Record params)) (Record params -> Maybe (Record params)) String (Maybe (Record params))

foreign import data UseSearch :: Type -> Type

-- | Read the exact parsed search parameters bound to this route's API handle.
useSearch
  :: forall path params search ctx loaderData
   . RouteApi path params search ctx loaderData
  -> Hook UseSearch search
useSearch api = unsafeHook (runEffectFn2 useSearch_ (routeApiParseSearch api) (routeApiId api))

foreign import useSearch_ :: forall search. EffectFn2 (Foreign -> search) String search

foreign import data UseOptionalSearch :: Type -> Type

-- | Safely read parsed search parameters from another route handle (`Nothing` if not matched).
useOptionalSearchFrom
  :: forall path params search ctx ownCtx ssr
   . RouteHandle path params search ctx ownCtx ssr
  -> Hook UseOptionalSearch (Maybe search)
useOptionalSearchFrom handle =
  unsafeHook (runEffectFn2 useOptionalSearch_ (map (routeParseSearch handle) <<< toMaybe) (routeId handle))

-- | Safely read parsed search parameters from a pathless layout handle (`Nothing` if not matched).
useOptionalSearchFromLayout
  :: forall id params search parentCtx ownCtx ssr
   . LayoutHandle id params search parentCtx ownCtx ssr
  -> Hook UseOptionalSearch (Maybe search)
useOptionalSearchFromLayout handle =
  unsafeHook (runEffectFn2 useOptionalSearch_ (map (layoutParseSearch handle) <<< toMaybe) (layoutId handle))

-- | Safely read parsed search parameters from the root route handle (`Routes.root`).
useOptionalSearchFromRoot
  :: forall search ownCtx ssr
   . RootHandle search ownCtx ssr
  -> Hook UseOptionalSearch (Maybe search)
useOptionalSearchFromRoot handle =
  unsafeHook (runEffectFn2 useOptionalSearch_ (map (rootParseSearch handle) <<< toMaybe) "__root__")

foreign import useOptionalSearch_ :: forall search. EffectFn2 (Nullable Foreign -> Maybe search) String (Maybe search)

foreign import data UseRouteContext :: Type -> Type

-- | Read the context that the layouts around this page return from `beforeLoad`.
useRouteContext
  :: forall path params search ctx loaderData
   . Wire (Record ctx)
  => RouteApi path params search ctx loaderData
  -> Hook UseRouteContext (Record ctx)
useRouteContext api = unsafeHook (runEffectFn2 useRouteContext_ fromWire (routeApiId api))

foreign import useRouteContext_ :: forall ctx. EffectFn2 (WireValue -> Record ctx) String (Record ctx)

foreign import data UseOptionalRouteContext :: Type -> Type

-- | Safely read route context (including any `ownCtx` provided by a parent route) from another
-- | route handle (`Nothing` if not matched).
useOptionalRouteContextFrom
  :: forall path params search parentCtx ownCtx allCtx ssr
   . Union parentCtx ownCtx allCtx
  => Nub allCtx allCtx
  => Wire (Record allCtx)
  => RouteHandle path params search parentCtx ownCtx ssr
  -> Hook UseOptionalRouteContext (Maybe (Record allCtx))
useOptionalRouteContextFrom handle =
  unsafeHook (runEffectFn2 useOptionalRouteContext_ (map fromWire <<< toMaybe) (routeId handle))

-- | Safely read route context (inherited + own) from a pathless layout handle (`Nothing` if not matched).
useOptionalRouteContextFromLayout
  :: forall id params search parentCtx ownCtx allCtx ssr
   . Union parentCtx ownCtx allCtx
  => Nub allCtx allCtx
  => Wire (Record allCtx)
  => LayoutHandle id params search parentCtx ownCtx ssr
  -> Hook UseOptionalRouteContext (Maybe (Record allCtx))
useOptionalRouteContextFromLayout handle =
  unsafeHook (runEffectFn2 useOptionalRouteContext_ (map fromWire <<< toMaybe) (layoutId handle))

-- | Safely read root route context (`RootContext.purs`) from `Routes.root`.
useOptionalRouteContextFromRoot
  :: forall search ownCtx ssr
   . Wire (Record ownCtx)
  => RootHandle search ownCtx ssr
  -> Hook UseOptionalRouteContext (Maybe (Record ownCtx))
useOptionalRouteContextFromRoot _ =
  unsafeHook (runEffectFn2 useOptionalRouteContext_ (map fromWire <<< toMaybe) "__root__")

foreign import useOptionalRouteContext_ :: forall ctx. EffectFn2 (Nullable WireValue -> Maybe (Record ctx)) String (Maybe (Record ctx))

foreign import data UseLoaderData :: Type -> Type

-- | Read what the route's loader returned.
useLoaderData
  :: forall path params search ctx loaderData
   . RouteApi path params search ctx loaderData
  -> Hook UseLoaderData loaderData
useLoaderData api = unsafeHook (runEffectFn2 useLoaderData_ (decodeLoaderWire api) (routeApiId api))

foreign import useLoaderData_ :: forall loaderData. EffectFn2 (WireValue -> loaderData) String loaderData

foreign import data Navigate :: Type
foreign import data UseNavigate :: Type -> Type

type NavigateOptions search =
  ( search :: search
  , updateSearch :: search -> search
  , hash :: String
  , replace :: Boolean
  , resetScroll :: Boolean
  , hashScrollIntoView :: Boolean
  , viewTransition :: Boolean
  , reloadDocument :: Boolean
  , ignoreBlocker :: Boolean
  )

-- | Obtain a programmatic navigation function (`navigateTo`, `navigateWith`).
useNavigate :: Hook UseNavigate Navigate
useNavigate = unsafeHook useNavigate_

foreign import useNavigate_ :: Effect Navigate

-- | Programmatically navigate to a known route with its exact required params.
navigateTo
  :: forall path params search ctx ownCtx ssr
   . Navigate
  -> RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Aff Unit
navigateTo nav handle params = navigateWith nav handle params {}

-- | Programmatically navigate to a known route with any subset of `NavigateOptions`
-- | (such as `search`, `updateSearch`, `replace`, `hash`, `resetScroll`, `viewTransition`).
navigateWith
  :: forall path params search ctx ownCtx ssr opts opts_ optsList
   . Union opts opts_ (NavigateOptions search)
  => RowToList opts optsList
  => ExclusiveSearchOption optsList
  => Navigate
  -> RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Record opts
  -> Aff Unit
navigateWith nav handle params opts =
  toAffE $ runEffectFn3 navigateWith_
    { parseSearch: routeParseSearch handle, serializeSearch: routeSerializeSearch handle }
    nav
    (unsafeUnion { to: routePath handle, params } opts)

foreign import navigateWith_
  :: forall search opts
   . EffectFn3
       { parseSearch :: Foreign -> search, serializeSearch :: search -> Foreign }
       Navigate
       opts
       (Promise Unit)

foreign import data UseLocation :: Type -> Type

-- | Subscribe to the current router `Location`.
useLocation :: Hook UseLocation Location
useLocation = unsafeHook useLocation_

foreign import useLocation_ :: Effect Location

-- | Whether the router is idle or loading a pending navigation.
data RouterStatus
  = RouterIdle
  | RouterPending

derive instance Eq RouterStatus

type RouterStatusSnapshot =
  { status :: RouterStatus
  , isLoading :: Boolean
  , location :: Location
  }

foreign import data UseRouterState :: Type -> Type

-- | Subscribe to the router's loading status and current location (e.g. for a global progress bar).
useRouterState :: Hook UseRouterState RouterStatusSnapshot
useRouterState = unsafeHook (runEffectFn2 useRouterState_ RouterIdle RouterPending)

foreign import useRouterState_ :: EffectFn2 RouterStatus RouterStatus RouterStatusSnapshot

-- | Exhaustive state of a navigation blocker (`useBlocker`).
data BlockerState
  = BlockerIdle
  | BlockerBlocked
      { currentPathname :: String
      , nextPathname :: String
      , action :: String
      , proceed :: Effect Unit
      , reset :: Effect Unit
      }

type BlockerConfig =
  { shouldBlock :: { currentPathname :: String, nextPathname :: String, action :: String } -> Effect Boolean
  , enableBeforeUnload :: Boolean
  , disabled :: Boolean
  }

foreign import data UseBlocker :: Type -> Type

-- | Block in-app navigation (and optionally browser unload) when a condition holds, e.g. unsaved form changes.
useBlocker :: BlockerConfig -> Hook UseBlocker BlockerState
useBlocker cfg = unsafeHook (runEffectFn3 useBlocker_ BlockerIdle BlockerBlocked cfg)

foreign import useBlocker_
  :: EffectFn3
       BlockerState
       ({ currentPathname :: String, nextPathname :: String, action :: String, proceed :: Effect Unit, reset :: Effect Unit } -> BlockerState)
       BlockerConfig
       BlockerState

foreign import data MatchRoute :: Type
foreign import data UseMatchRoute :: Type -> Type

-- | Subscribe to router state and return a matcher function (`matchRoute`, `matchRouteFuzzy`).
useMatchRoute :: Hook UseMatchRoute MatchRoute
useMatchRoute = unsafeHook useMatchRoute_

foreign import useMatchRoute_ :: Effect MatchRoute

-- | Check whether a route matches the current location exactly.
matchRoute
  :: forall path params search ctx ownCtx ssr
   . MatchRoute
  -> RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Maybe (Record params)
matchRoute matcher handle params =
  toMaybe (runFn2 matchRoute_ matcher { to: routePath handle, params, fuzzy: false })

-- | Check whether a route matches the current location or any of its descendants.
matchRouteFuzzy
  :: forall path params search ctx ownCtx ssr
   . MatchRoute
  -> RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Maybe (Record params)
matchRouteFuzzy matcher handle params =
  toMaybe (runFn2 matchRoute_ matcher { to: routePath handle, params, fuzzy: true })

-- | Check whether a route matches the current location for any path parameters,
-- | returning the matched parameters on a match.
matchRouteAny
  :: forall path params search ctx ownCtx ssr
   . MatchRoute
  -> RouteHandle path params search ctx ownCtx ssr
  -> Maybe (Record params)
matchRouteAny matcher handle =
  toMaybe (runFn2 matchRoute_ matcher { to: routePath handle, fuzzy: false })

-- | Check whether a route (or any of its descendants) matches the current location for
-- | any path parameters, returning the matched parameters on a match.
matchRouteFuzzyAny
  :: forall path params search ctx ownCtx ssr
   . MatchRoute
  -> RouteHandle path params search ctx ownCtx ssr
  -> Maybe (Record params)
matchRouteFuzzyAny matcher handle =
  toMaybe (runFn2 matchRoute_ matcher { to: routePath handle, fuzzy: true })

foreign import matchRoute_ :: forall opts params. Fn2 MatchRoute opts (Nullable (Record params))

foreign import data UseLocalization :: Type -> Type

-- | The current language and page, for `localizedHref`. Server and browser give the same value.
useLocalization :: Hook UseLocalization Localization
useLocalization = unsafeHook (runEffectFn1 useLocalization_ localizationFromRaw)

foreign import useLocalization_ :: EffectFn1 (RawLocalization -> Localization) Localization

-- | The language of the current URL, e.g. for `<html lang>`.
useLocale :: forall locale. Locales locale -> Hook UseLocalization locale
useLocale locales = unsafeHook (localeOf locales <$> runEffectFn1 useLocalization_ localizationFromRaw)

foreign import data UseCanGoBack :: Type -> Type

-- | Whether the browser history has an entry to go back to (pair with `historyBack`).
useCanGoBack :: Hook UseCanGoBack Boolean
useCanGoBack = unsafeHook useCanGoBack_

foreign import useCanGoBack_ :: Effect Boolean

foreign import data UseHydrated :: Type -> Type

-- | `false` during SSR and initial hydration, `true` once hydrated in the browser.
useHydrated :: Hook UseHydrated Boolean
useHydrated = unsafeHook useHydrated_

foreign import useHydrated_ :: Effect Boolean

foreign import data RouterInstance :: Type
foreign import data UseRouter :: Type -> Type

-- | Access the active TanStack `RouterInstance`.
useRouter :: Hook UseRouter RouterInstance
useRouter = unsafeHook useRouter_

foreign import useRouter_ :: Effect RouterInstance

-- | Invalidate active route loaders so they re-fetch fresh data.
invalidateRouter :: RouterInstance -> Aff Unit
invalidateRouter router = toAffE (runEffectFn1 invalidateRouter_ router)

type InvalidateOptions =
  ( sync :: Boolean
  , forcePending :: Boolean
  )

-- | Invalidate active route loaders with options (`sync`, `forcePending`).
invalidateRouterWith
  :: forall opts opts_
   . Union opts opts_ InvalidateOptions
  => RouterInstance
  -> Record opts
  -> Aff Unit
invalidateRouterWith router opts = toAffE (runEffectFn2 invalidateRouterWith_ router opts)

-- | Navigate back one entry in router history.
historyBack :: RouterInstance -> Effect Unit
historyBack = runEffectFn1 historyBack_

-- | Navigate forward one entry in router history.
historyForward :: RouterInstance -> Effect Unit
historyForward = runEffectFn1 historyForward_

-- | Move `n` entries in router history (negative goes back, positive goes forward).
historyGo :: RouterInstance -> Int -> Effect Unit
historyGo = runEffectFn2 historyGo_

type PreloadOptions search =
  ( search :: search
  , hash :: String
  )

-- | Eagerly preload a route's code and loader data.
preloadRoute
  :: forall path params search ctx ownCtx ssr
   . RouterInstance
  -> RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Aff Unit
preloadRoute router handle params = preloadRouteWith router handle params {}

-- | Eagerly preload a route with optional `search` or `hash`.
preloadRouteWith
  :: forall path params search ctx ownCtx ssr opts opts_
   . Union opts opts_ (PreloadOptions search)
  => RouterInstance
  -> RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Record opts
  -> Aff Unit
preloadRouteWith router handle params opts =
  toAffE $ runEffectFn3 preloadRouteWith_
    { parseSearch: routeParseSearch handle, serializeSearch: routeSerializeSearch handle }
    router
    (unsafeUnion { to: routePath handle, params } opts)

-- | Clear the router's cached loader matches.
clearCache :: RouterInstance -> Effect Unit
clearCache = runEffectFn1 clearCache_

foreign import invalidateRouter_ :: EffectFn1 RouterInstance (Promise Unit)
foreign import invalidateRouterWith_ :: forall opts. EffectFn2 RouterInstance opts (Promise Unit)
foreign import historyBack_ :: EffectFn1 RouterInstance Unit
foreign import historyForward_ :: EffectFn1 RouterInstance Unit
foreign import historyGo_ :: EffectFn2 RouterInstance Int Unit
foreign import preloadRouteWith_
  :: forall search opts
   . EffectFn3
       { parseSearch :: Foreign -> search, serializeSearch :: search -> Foreign }
       RouterInstance
       opts
       (Promise Unit)
foreign import clearCache_ :: EffectFn1 RouterInstance Unit
