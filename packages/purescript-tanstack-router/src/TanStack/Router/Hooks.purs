-- | Type-safe, crash-free React hooks for TanStack Router.
-- |
-- | - `useParams`, `useSearch`, and `useRouteContext` bind to a route's own `StaticRouteApi`
-- |   or `LoadedRouteApi` using its exact TanStack route ID (pathless-layout safe).
-- | - `useLoaderData` ONLY accepts `LoadedRouteApi` (compile error on static routes) and
-- |   automatically decodes `Wire` ADTs (`Maybe`, `Either`, `Tuple`, `Deferred`).
-- | - Cross-route lookups (`useOptional*From`) return `Maybe` via `shouldThrow: false`.
module TanStack.Router.Hooks
  ( UseParams
  , useParams
  , UseOptionalParams
  , useOptionalParamsFrom
  , UseSearch
  , useSearch
  , UseOptionalSearch
  , useOptionalSearchFrom
  , UseRouteContext
  , useRouteContext
  , UseOptionalRouteContext
  , useOptionalRouteContextFrom
  , UseLoaderData
  , useLoaderData
  , Navigate
  , UseNavigate
  , useNavigate
  , navigateTo
  , navigateToWithSearch
  , module LocationReexport
  , UseLocation
  , useLocation
  , UseLocalization
  , useLocalization
  , useLocale
  , UseCanGoBack
  , useCanGoBack
  , UseHydrated
  , useHydrated
  , RouterInstance
  , UseRouter
  , useRouter
  , invalidateRouter
  ) where

import Prelude

import Control.Promise (Promise, toAffE)
import Data.Maybe (Maybe)
import Data.Nullable (Nullable, toMaybe)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Foreign (Foreign)
import React.Basic.Hooks (Hook, unsafeHook)
import TanStack.Router.Locale (Locales, Localization, RawLocalization, localeOf, localizationFromRaw)
import TanStack.Router.Route (class HasRouteApi, LoadedRouteApi, Location, RouteHandle, decodeLoaderWire, routeApiId, routeApiParseSearch, routeId, routeParseSearch, routePath, routeSerializeSearch)
import TanStack.Router.Route (Location) as LocationReexport
import TanStack.Router.Serializable (class Wire, WireValue, fromWire)

foreign import data UseParams :: Type -> Type

-- | Read the exact typed path parameters bound to this route's API handle.
useParams
  :: forall api path params search ctx
   . HasRouteApi api path params search ctx
  => api
  -> Hook UseParams (Record params)
useParams api = unsafeHook (runEffectFn1 useParams_ (routeApiId api))

foreign import useParams_ :: forall params. EffectFn1 String (Record params)

foreign import data UseOptionalParams :: Type -> Type

-- | Safely read path parameters from another route handle (returns `Nothing` if not matched).
useOptionalParamsFrom
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
  -> Hook UseOptionalParams (Maybe (Record params))
useOptionalParamsFrom handle =
  unsafeHook (toMaybe <$> runEffectFn1 useOptionalParams_ (routeId handle))

foreign import useOptionalParams_ :: forall params. EffectFn1 String (Nullable (Record params))

foreign import data UseSearch :: Type -> Type

-- | Read the exact parsed search parameters bound to this route's API handle.
useSearch
  :: forall api path params search ctx
   . HasRouteApi api path params search ctx
  => api
  -> Hook UseSearch search
useSearch api = unsafeHook (runEffectFn2 useSearch_ (routeApiParseSearch api) (routeApiId api))

foreign import useSearch_ :: forall search. EffectFn2 (Foreign -> search) String search

foreign import data UseOptionalSearch :: Type -> Type

-- | Safely read parsed search parameters from another route handle (`Nothing` if not matched).
useOptionalSearchFrom
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
  -> Hook UseOptionalSearch (Maybe search)
useOptionalSearchFrom handle =
  unsafeHook (runEffectFn2 useOptionalSearch_ (map (routeParseSearch handle) <<< toMaybe) (routeId handle))

foreign import useOptionalSearch_ :: forall search. EffectFn2 (Nullable Foreign -> Maybe search) String (Maybe search)

foreign import data UseRouteContext :: Type -> Type

-- | Read the statically guaranteed route context (inherited from parent pathless layouts
-- | and this route's `beforeLoad`). Accessing fields not provided by a layout is a compile error.
useRouteContext
  :: forall api path params search ctx
   . HasRouteApi api path params search ctx
  => Wire (Record ctx)
  => api
  -> Hook UseRouteContext (Record ctx)
useRouteContext api = unsafeHook (runEffectFn2 useRouteContext_ fromWire (routeApiId api))

foreign import useRouteContext_ :: forall ctx. EffectFn2 (WireValue -> Record ctx) String (Record ctx)

foreign import data UseOptionalRouteContext :: Type -> Type

-- | Safely read route context from another route handle (`Nothing` if not matched).
useOptionalRouteContextFrom
  :: forall path params search ctx ssr
   . Wire (Record ctx)
  => RouteHandle path params search ctx ssr
  -> Hook UseOptionalRouteContext (Maybe (Record ctx))
useOptionalRouteContextFrom handle =
  unsafeHook (runEffectFn2 useOptionalRouteContext_ (map fromWire <<< toMaybe) (routeId handle))

foreign import useOptionalRouteContext_ :: forall ctx. EffectFn2 (Nullable WireValue -> Maybe (Record ctx)) String (Maybe (Record ctx))

foreign import data UseLoaderData :: Type -> Type

-- | Read the loader data statically bound to a `LoadedRouteApi`.
-- | Calling this on a `defineStaticRoute`'s `StaticRouteApi` is a compile-time error.
useLoaderData
  :: forall path params search ctx loaderData
   . LoadedRouteApi path params search ctx loaderData
  -> Hook UseLoaderData loaderData
useLoaderData api = unsafeHook (runEffectFn2 useLoaderData_ (decodeLoaderWire api) (routeApiId api))

foreign import useLoaderData_ :: forall loaderData. EffectFn2 (WireValue -> loaderData) String loaderData

foreign import data Navigate :: Type
foreign import data UseNavigate :: Type -> Type

useNavigate :: Hook UseNavigate Navigate
useNavigate = unsafeHook useNavigate_

foreign import useNavigate_ :: Effect Navigate

-- | Programmatically navigate to a known route with its exact required params.
navigateTo
  :: forall path params search ctx ssr
   . Navigate
  -> RouteHandle path params search ctx ssr
  -> Record params
  -> Aff Unit
navigateTo nav handle params =
  toAffE $ runEffectFn2 navigate_ nav { to: routePath handle, params }

-- | Programmatically navigate to a known route with both params and encoded URL search state.
navigateToWithSearch
  :: forall path params search ctx ssr
   . Navigate
  -> RouteHandle path params search ctx ssr
  -> Record params
  -> search
  -> Aff Unit
navigateToWithSearch nav handle params search =
  toAffE $ runEffectFn2 navigate_ nav { to: routePath handle, params, search: routeSerializeSearch handle search }

foreign import navigate_ :: forall opts. EffectFn2 Navigate (Record opts) (Promise Unit)

foreign import data UseLocation :: Type -> Type

useLocation :: Hook UseLocation Location
useLocation = unsafeHook useLocation_

foreign import useLocation_ :: Effect Location

foreign import data UseLocalization :: Type -> Type

-- | The current language and page, for `localizedHref`. Server and browser give the same value.
useLocalization :: Hook UseLocalization Localization
useLocalization = unsafeHook (localizationFromRaw <$> useLocalization_)

foreign import useLocalization_ :: Effect RawLocalization

-- | The language of the current URL, e.g. for `<html lang>`.
useLocale :: forall locale. Locales locale -> Hook UseLocalization locale
useLocale locales = unsafeHook (localeOf locales <<< localizationFromRaw <$> useLocalization_)

foreign import data UseCanGoBack :: Type -> Type

useCanGoBack :: Hook UseCanGoBack Boolean
useCanGoBack = unsafeHook useCanGoBack_

foreign import useCanGoBack_ :: Effect Boolean

foreign import data UseHydrated :: Type -> Type

useHydrated :: Hook UseHydrated Boolean
useHydrated = unsafeHook useHydrated_

foreign import useHydrated_ :: Effect Boolean

foreign import data RouterInstance :: Type
foreign import data UseRouter :: Type -> Type

useRouter :: Hook UseRouter RouterInstance
useRouter = unsafeHook useRouter_

foreign import useRouter_ :: Effect RouterInstance

-- | Invalidate active route loaders so they re-fetch fresh data.
invalidateRouter :: RouterInstance -> Aff Unit
invalidateRouter router = toAffE (runEffectFn1 invalidateRouter_ router)

foreign import invalidateRouter_ :: EffectFn1 RouterInstance (Promise Unit)
