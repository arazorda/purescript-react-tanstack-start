module BothSearchAndUpdateSearchRedirect where

import Prelude

import Generated.Routes as Routes
import TanStack.Router (redirectWith)
bad = redirectWith Routes.layoutPrivateHome {} { search: unit, updateSearch: identity }
