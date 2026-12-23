module StringAsScriptOnce where

import Prelude

import React.Basic (JSX)
import TanStack.Router (scriptOnce)
bad :: String -> JSX
bad text = scriptOnce text
