module BothSearchAndUpdateSearchLink where

import Prelude

import Generated.Routes as Routes
import TanStack.Router (linkWith)
bad = linkWith Routes.layoutPrivateHome {} { search: unit, updateSearch: identity } []
