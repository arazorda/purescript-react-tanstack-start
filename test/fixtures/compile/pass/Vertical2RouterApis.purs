module Vertical2RouterApis where

import Prelude

import Data.Maybe (Maybe(..))
import Effect.Aff (Aff)
import Foreign.Object as Object
import Generated.Routes as Routes
import React.Basic (JSX)
import TanStack.Router (BlockerState(..), RedirectTarget, RouteOutcome, RouterStatus(..), SearchCodec, activeLinkProps, activeOptions, booleanParam, clearCache, defaultedParam, errorMessage, historyBack, historyForward, historyGo, intParam, invalidateRouterWith, linkWith, matchRoute, matchRouteFuzzy, navigateWith, notFoundAt, notFoundAtRoot, optionalParam, preloadRoute, redirectExternalWith, redirectWith, recordSearchCodec, stringArrayParam, trimmedStringParam, useBlocker, useMatchRoute, useNavigate, useRouter, useRouterState, viaParam)
type FilterSearch = { q :: Maybe String, page :: Int, archived :: Boolean, tags :: Array String }
filterCodec :: SearchCodec FilterSearch
filterCodec = recordSearchCodec
  { q: optionalParam trimmedStringParam
  , page: defaultedParam 1 intParam
  , archived: defaultedParam false booleanParam
  , tags: defaultedParam [] stringArrayParam
  }
okLink :: JSX
okLink = linkWith Routes.layoutPrivateHome {}
  { className: "nav"
  , activeOptions: activeOptions { exact: true, includeSearch: false }
  , activeProps: activeLinkProps { className: "active", _aria: Object.singleton "current" "page" }
  , _aria: Object.singleton "label" "Home"
  , _data: Object.singleton "testid" "home-link"
  , disabled: false
  , viewTransition: true
  } []
okRedirect :: RedirectTarget
okRedirect = redirectWith Routes.layoutPrivateHome {} { statusCode: 301, replace: true, hash: "top" }
okExtRedirect :: RedirectTarget
okExtRedirect = redirectExternalWith "https://example.com" { statusCode: 302 }
okNotFound :: RouteOutcome Unit
okNotFound = notFoundAt Routes.layoutPrivateHome
okRootNotFound :: RouteOutcome Unit
okRootNotFound = notFoundAtRoot
okErrMsg :: _ -> String
okErrMsg = errorMessage
