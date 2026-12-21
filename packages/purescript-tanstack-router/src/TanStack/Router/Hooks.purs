-- | Type-safe React hooks for TanStack Router, compatible with `purescript-react-basic-hooks`.
module TanStack.Router.Hooks
  ( UseParams
  , useParams
  , useParamsFrom
  , UseSearch
  , useSearch
  , useSearchFrom
  , UseLoaderData
  , useLoaderData
  , Navigate
  , UseNavigate
  , useNavigate
  , navigateTo
  , navigateToWithSearch
  , Location
  , UseLocation
  , useLocation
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
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import React.Basic.Hooks (Hook, unsafeHook)
import TanStack.Router.Route (RouteApi, RouteHandle, routeApiPath, routePath)

foreign import data UseParams :: Type -> Type

-- | Read the exact typed path parameters bound to this route's `RouteApi`.
useParams
  :: forall path params search loaderData
   . RouteApi path params search loaderData
  -> Hook UseParams (Record params)
useParams api = unsafeHook (runEffectFn1 useParams_ (routeApiPath api))

-- | Read the exact typed path parameters for an ancestor/target `RouteHandle`.
useParamsFrom
  :: forall path params search
   . RouteHandle path params search
  -> Hook UseParams (Record params)
useParamsFrom handle = unsafeHook (runEffectFn1 useParams_ (routePath handle))

foreign import useParams_ :: forall params. EffectFn1 String (Record params)

foreign import data UseSearch :: Type -> Type

-- | Read the exact validated search parameters bound to this route's `RouteApi`.
useSearch
  :: forall path params search loaderData
   . RouteApi path params search loaderData
  -> Hook UseSearch search
useSearch api = unsafeHook (runEffectFn1 useSearch_ (routeApiPath api))

-- | Read the exact validated search parameters for an ancestor/target `RouteHandle`.
useSearchFrom
  :: forall path params search
   . RouteHandle path params search
  -> Hook UseSearch search
useSearchFrom handle = unsafeHook (runEffectFn1 useSearch_ (routePath handle))

foreign import useSearch_ :: forall search. EffectFn1 String search

foreign import data UseLoaderData :: Type -> Type

-- | Read the loader data statically bound to this route's `RouteApi`.
-- | Impossible to read with a mismatched type or from the wrong route.
useLoaderData
  :: forall path params search loaderData
   . RouteApi path params search loaderData
  -> Hook UseLoaderData loaderData
useLoaderData api = unsafeHook (runEffectFn1 useLoaderData_ (routeApiPath api))

foreign import useLoaderData_ :: forall loaderData. EffectFn1 String loaderData

foreign import data Navigate :: Type
foreign import data UseNavigate :: Type -> Type

useNavigate :: Hook UseNavigate Navigate
useNavigate = unsafeHook useNavigate_

foreign import useNavigate_ :: Effect Navigate

-- | Programmatically navigate to a known route with its exact required params.
navigateTo
  :: forall path params search
   . Navigate
  -> RouteHandle path params search
  -> Record params
  -> Aff Unit
navigateTo nav handle params =
  toAffE $ runEffectFn2 navigate_ nav { to: routePath handle, params }

-- | Programmatically navigate to a known route with both params and search state.
navigateToWithSearch
  :: forall path params search
   . Navigate
  -> RouteHandle path params search
  -> Record params
  -> search
  -> Aff Unit
navigateToWithSearch nav handle params search =
  toAffE $ runEffectFn2 navigate_ nav { to: routePath handle, params, search }

foreign import navigate_ :: forall opts. EffectFn2 Navigate (Record opts) (Promise Unit)

type Location =
  { href :: String
  , pathname :: String
  , searchStr :: String
  , hash :: String
  }

foreign import data UseLocation :: Type -> Type

useLocation :: Hook UseLocation Location
useLocation = unsafeHook useLocation_

foreign import useLocation_ :: Effect Location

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
