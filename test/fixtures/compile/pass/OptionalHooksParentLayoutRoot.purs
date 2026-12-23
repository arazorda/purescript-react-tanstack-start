module OptionalHooksParentLayoutRoot where

import Prelude

import Data.Maybe (Maybe)
import React.Basic.Hooks (Hook)
import TanStack.Router (LayoutHandle, MatchRoute, RootHandle, RouteHandle, SSRFull, UseOptionalRouteContext, UseOptionalSearch, matchRouteAny, matchRouteFuzzyAny, useOptionalRouteContextFrom, useOptionalRouteContextFromLayout, useOptionalRouteContextFromRoot, useOptionalSearchFromLayout, useOptionalSearchFromRoot)
checkParentCtx :: RouteHandle "/org/$orgId" ( orgId :: String ) Unit ( theme :: String ) ( org :: String ) SSRFull -> Hook UseOptionalRouteContext (Maybe { theme :: String, org :: String })
checkParentCtx = useOptionalRouteContextFrom
checkLayoutSearch :: LayoutHandle "/_app" () { tab :: String } () () SSRFull -> Hook UseOptionalSearch (Maybe { tab :: String })
checkLayoutSearch = useOptionalSearchFromLayout
checkLayoutCtx :: LayoutHandle "/_app" () Unit ( theme :: String ) ( user :: String ) SSRFull -> Hook UseOptionalRouteContext (Maybe { theme :: String, user :: String })
checkLayoutCtx = useOptionalRouteContextFromLayout
checkRootSearch :: RootHandle { q :: String } () SSRFull -> Hook UseOptionalSearch (Maybe { q :: String })
checkRootSearch = useOptionalSearchFromRoot
checkRootCtx :: RootHandle Unit ( theme :: String ) SSRFull -> Hook UseOptionalRouteContext (Maybe { theme :: String })
checkRootCtx = useOptionalRouteContextFromRoot
checkMatchAny :: MatchRoute -> RouteHandle "/org/$orgId" ( orgId :: String ) Unit () () SSRFull -> Maybe { orgId :: String }
checkMatchAny = matchRouteAny
checkMatchFuzzyAny :: MatchRoute -> RouteHandle "/org/$orgId" ( orgId :: String ) Unit () () SSRFull -> Maybe { orgId :: String }
checkMatchFuzzyAny = matchRouteFuzzyAny
