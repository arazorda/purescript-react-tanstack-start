module BadScriptAttr where

import Prelude

import TanStack.Router (HeadScript, externalScript)
bad :: HeadScript
bad = externalScript "/app.js" { defer: "true" }
