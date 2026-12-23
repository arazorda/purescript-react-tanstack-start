module WrongLoaderType where

import Prelude

import Generated.Routes as Routes
import Data.Maybe (Maybe(..))
import TanStack.Router (RouteApi, RouteOutcome(..), defaultSplitRoute, defineSplitRoute)
bad :: RouteApi "/home" () Unit () Boolean
bad = (defineSplitRoute Routes.layoutPrivateHome defaultSplitRoute
  { loader = Just \_ -> pure (Ok "text") }).api
