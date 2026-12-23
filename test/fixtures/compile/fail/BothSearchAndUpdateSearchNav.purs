module BothSearchAndUpdateSearchNav where

import Prelude

import Generated.Routes as Routes
import TanStack.Router (Navigate, navigateWith)
bad :: Navigate -> _
bad nav = navigateWith nav Routes.layoutPrivateHome {} { search: unit, updateSearch: identity }
