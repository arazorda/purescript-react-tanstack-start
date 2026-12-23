module BadMetaAttr where

import Prelude

import TanStack.Router (MetaTag, meta)
bad :: MetaTag
bad = meta { charset: "utf-8" }
