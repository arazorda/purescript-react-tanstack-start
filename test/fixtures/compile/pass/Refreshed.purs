module Refreshed where

import Prelude

import React.Basic.DOM as R
import React.Basic.Hooks (Component, component, useState')
import React.Basic.Hooks as React
data Mode = Light | Dark String
mkMode :: Component Mode
mkMode = component "Mode" \initial -> React.do
  _ <- useState' initial
  pure (R.text "mode")
