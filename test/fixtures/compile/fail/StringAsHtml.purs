module StringAsHtml where

import Prelude

import React.Basic (JSX)
import React.Basic.DOM as R
bad :: String -> JSX
bad text = R.div { dangerouslySetInnerHTML: { __html: text } }
