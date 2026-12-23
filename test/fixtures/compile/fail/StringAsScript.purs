module StringAsScript where

import Prelude

import TanStack.Router (HeadScript, inlineScript)
bad :: String -> HeadScript
bad text = inlineScript text {}
