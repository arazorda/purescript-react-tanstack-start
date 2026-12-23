module StringAsStyle where

import Prelude

import TanStack.Router (HeadStyle, inlineStyle)
bad :: String -> HeadStyle
bad text = inlineStyle text {}
