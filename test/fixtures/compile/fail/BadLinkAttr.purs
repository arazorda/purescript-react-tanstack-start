module BadLinkAttr where

import Prelude

import TanStack.Router (LinkTag, linkTag)
bad :: LinkTag
bad = linkTag { rel: "alternate", href: "/", hreflang: "en" }
