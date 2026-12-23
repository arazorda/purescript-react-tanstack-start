module WidenParent where

import Prelude

import Generated.Routes as Routes
import TanStack.Router (SSRFull(..), restrictSSR)
bad = restrictSSR SSRFull Routes.layoutPrivateHome
