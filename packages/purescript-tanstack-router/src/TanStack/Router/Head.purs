-- | Document head tags: `<meta>`, `<link>`, `<style>`, `<script>`, and JSON-LD.
-- |
-- | Every helper uses React's prop names (`charSet`, `httpEquiv`, `hrefLang`, `crossOrigin`)
-- | and real `Boolean` values for HTML boolean attributes (`async`, `defer`, `noModule`).
module TanStack.Router.Head
  ( HeadMeta
  , emptyHeadMeta
  , RawHead
  , formatHeadMeta
  , MetaTag
  , MetaProps
  , meta
  , metaCharSet
  , metaName
  , metaProperty
  , metaHttpEquiv
  , LinkTag
  , LinkOptionalProps
  , PreloadLinkProps
  , linkTag
  , canonicalLink
  , iconLink
  , stylesheetLink
  , preconnectLink
  , preloadLink
  , HeadStyle
  , HeadStyleProps
  , inlineStyle
  , HeadScript
  , ExternalScriptProps
  , InlineScriptProps
  , externalScript
  , inlineScript
  , JsonLd
  , jsonLd
  ) where

import Prelude

import Data.Maybe (Maybe(..))
import Foreign (Foreign)
import Foreign.Object as Object
import Prim.Row (class Union)
import React.Basic.DOM (TrustedHtml)
import Record.Unsafe.Union (unsafeUnion)
import TanStack.Router.Serializable (class PlainJson, toPlainJson)
import Unsafe.Coerce (unsafeCoerce)

type HeadMeta =
  { title :: Maybe String
  , meta :: Array MetaTag
  , links :: Array LinkTag
  , styles :: Array HeadStyle
  , scripts :: Array HeadScript
  , jsonLd :: Array JsonLd
  }

emptyHeadMeta :: HeadMeta
emptyHeadMeta =
  { title: Nothing
  , meta: []
  , links: []
  , styles: []
  , scripts: []
  , jsonLd: []
  }

-- | A `<meta>` tag in the document head.
foreign import data MetaTag :: Type

-- | Typed React `<meta>` attributes.
type MetaProps =
  ( charSet :: String
  , name :: String
  , property :: String
  , content :: String
  , httpEquiv :: String
  , media :: String
  , itemProp :: String
  , lang :: String
  , id :: String
  )

-- | Build a `<meta>` tag with any subset of `MetaProps` (e.g. `theme-color` with `media`).
meta
  :: forall r r_
   . Union r r_ MetaProps
  => Record r
  -> MetaTag
meta = unsafeCoerce

-- | `<meta charSet="...">`.
metaCharSet :: String -> MetaTag
metaCharSet charSet = unsafeCoerce { charSet }

-- | `<meta name="..." content="...">` (e.g. `description`, `viewport`, `robots`, `twitter:card`).
-- | A child route's tag with the same `name` overrides the root route's tag.
metaName :: String -> String -> MetaTag
metaName name content = unsafeCoerce { name, content }

-- | `<meta property="..." content="...">` (e.g. Open Graph tags such as `og:title`, `og:image`).
-- | A child route's tag with the same `property` overrides the root route's tag.
metaProperty :: String -> String -> MetaTag
metaProperty property content = unsafeCoerce { property, content }

-- | `<meta httpEquiv="..." content="...">`.
metaHttpEquiv :: String -> String -> MetaTag
metaHttpEquiv httpEquiv content = unsafeCoerce { httpEquiv, content }

-- | A `<link>` tag in the document head.
foreign import data LinkTag :: Type

-- | Optional React `<link>` attributes beyond `rel` and `href`.
type LinkOptionalProps =
  ( as :: String
  , type :: String
  , sizes :: String
  , media :: String
  , crossOrigin :: String
  , hrefLang :: String
  , integrity :: String
  , referrerPolicy :: String
  , fetchPriority :: String
  , imageSrcSet :: String
  , imageSizes :: String
  , title :: String
  , color :: String
  , precedence :: String
  , blocking :: String
  , disabled :: Boolean
  , id :: String
  )

-- | Optional React `<link rel="preload">` attributes beyond `href` and `as`.
type PreloadLinkProps =
  ( type :: String
  , media :: String
  , crossOrigin :: String
  , integrity :: String
  , referrerPolicy :: String
  , fetchPriority :: String
  , imageSrcSet :: String
  , imageSizes :: String
  , blocking :: String
  , id :: String
  )

-- | Build a `<link rel="..." href="...">` tag with any subset of `LinkOptionalProps`.
linkTag
  :: forall r r_
   . Union r r_ LinkOptionalProps
  => { rel :: String, href :: String | r }
  -> LinkTag
linkTag = unsafeCoerce

-- | `<link rel="canonical" href="...">`.
canonicalLink :: String -> LinkTag
canonicalLink href = linkTag { rel: "canonical", href }

-- | `<link rel="icon" href="...">`.
iconLink :: String -> LinkTag
iconLink href = linkTag { rel: "icon", href }

-- | `<link rel="stylesheet" href="...">`.
stylesheetLink :: String -> LinkTag
stylesheetLink href = linkTag { rel: "stylesheet", href }

-- | `<link rel="preconnect" href="...">`.
preconnectLink :: String -> LinkTag
preconnectLink href = linkTag { rel: "preconnect", href }

-- | `<link rel="preload" href="..." as="...">` with optional attributes (`type`, `crossOrigin`, etc.).
preloadLink
  :: forall r r_
   . Union r r_ PreloadLinkProps
  => { href :: String, as :: String | r }
  -> LinkTag
preloadLink props = unsafeCoerce (unsafeUnion { rel: "preload" } props)

-- | An inline `<style>` tag in the document head.
foreign import data HeadStyle :: Type

-- | Optional React `<style>` attributes.
type HeadStyleProps =
  ( media :: String
  , type :: String
  , title :: String
  , blocking :: String
  , id :: String
  )

-- | Inline CSS in `<head>`. A `</style>` in it would end the tag, so it takes `TrustedHtml`.
inlineStyle
  :: forall r r_
   . Union r r_ HeadStyleProps
  => TrustedHtml
  -> Record r
  -> HeadStyle
inlineStyle css attrs = unsafeCoerce (unsafeUnion { children: css } attrs)

-- | A `<script>` in the document head.
foreign import data HeadScript :: Type

-- | Optional React `<script src="...">` attributes.
type ExternalScriptProps =
  ( async :: Boolean
  , defer :: Boolean
  , noModule :: Boolean
  , type :: String
  , crossOrigin :: String
  , integrity :: String
  , referrerPolicy :: String
  , fetchPriority :: String
  , blocking :: String
  , id :: String
  )

-- | Optional React inline `<script>` attributes.
type InlineScriptProps =
  ( type :: String
  , noModule :: Boolean
  , blocking :: String
  , id :: String
  )

-- | Load a script from a URL, with optional attributes such as `{ defer: true }`.
externalScript
  :: forall r r_
   . Union r r_ ExternalScriptProps
  => String
  -> Record r
  -> HeadScript
externalScript src attrs = unsafeCoerce (unsafeUnion { src } attrs)

-- | Run a script written in the page. A `</script>` in it would end the tag, so it takes
-- | `TrustedHtml`. For structured data, use `jsonLd`.
inlineScript
  :: forall r r_
   . Union r r_ InlineScriptProps
  => TrustedHtml
  -> Record r
  -> HeadScript
inlineScript code attrs = unsafeCoerce (unsafeUnion { children: code } attrs)

-- | Structured data for search engines. TanStack Router escapes the text in it.
foreign import data JsonLd :: Type

jsonLd :: forall a. PlainJson a => a -> JsonLd
jsonLd value = unsafeCoerce (Object.singleton "script:ld+json" (toPlainJson value))

type RawHead =
  { meta :: Array Foreign
  , links :: Array LinkTag
  , styles :: Array HeadStyle
  , scripts :: Array HeadScript
  }

formatHeadMeta :: HeadMeta -> RawHead
formatHeadMeta h =
  let
    titleMeta = case h.title of
      Nothing -> []
      Just t -> [ unsafeCoerce { title: t } ]
  in
    { meta: titleMeta <> unsafeCoerce h.meta <> unsafeCoerce h.jsonLd
    , links: h.links
    , styles: h.styles
    , scripts: h.scripts
    }
