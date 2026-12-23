module BadLinkActiveOption where

import Prelude

import Generated.Routes as Routes
import TanStack.Router (activeOptions, linkWith)
bad = linkWith Routes.layoutPrivateHome {} { activeOptions: activeOptions { exact: "yes" } } []
