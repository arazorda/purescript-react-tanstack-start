module ValidHeadTags where

import Prelude

import Data.Maybe (Maybe(..))
import React.Basic (JSX)
import React.Basic.DOM (unsafeTrustedHtml)
import TanStack.Router (HeadMeta, canonicalLink, emptyHeadMeta, externalScript, iconLink, inlineScript, inlineStyle, meta, metaCharSet, metaHttpEquiv, metaName, metaProperty, preconnectLink, preloadLink, scriptOnce, stylesheetLink)
okHead :: HeadMeta
okHead = emptyHeadMeta
  { title = Just "Title"
  , meta =
      [ metaCharSet "utf-8"
      , metaName "description" "Desc"
      , metaProperty "og:image" "https://example.com/og.png"
      , metaHttpEquiv "x-ua-compatible" "IE=edge"
      , meta { name: "theme-color", content: "#000", media: "(prefers-color-scheme: dark)" }
      ]
  , links =
      [ canonicalLink "https://example.com"
      , iconLink "/favicon.ico"
      , stylesheetLink "/print.css"
      , preconnectLink "https://fonts.gstatic.com"
      , preloadLink { href: "/font.woff2", as: "font", type: "font/woff2", crossOrigin: "anonymous" }
      ]
  , styles = [ inlineStyle (unsafeTrustedHtml "body { color: #111; }") { media: "screen" } ]
  , scripts =
      [ externalScript "/a.js" { defer: true, async: false, crossOrigin: "anonymous" }
      , inlineScript (unsafeTrustedHtml "window.__x = 1;") { type: "module" }
      ]
  }
okOnce :: JSX
okOnce = scriptOnce (unsafeTrustedHtml "document.documentElement.dataset.theme = 'dark'")
