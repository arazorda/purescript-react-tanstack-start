module EffectInContext where

import Prelude

import TanStack.Router (LayoutHandle, SSRFull, defineLayoutRoute)
import Effect (Effect)
bad :: LayoutHandle "/private" () Unit () ( action :: Effect Unit ) SSRFull -> _
bad handle = defineLayoutRoute handle
