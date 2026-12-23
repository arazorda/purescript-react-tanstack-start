-- | One set of route files for several languages.
-- |
-- | The default language has no URL prefix (`/posts/1`). Every other language is prefixed
-- | with its code (`/fr/posts/1`). TanStack Router's `rewrite` removes the prefix before a
-- | route is matched and adds it to every URL the router builds, so route handles, params,
-- | links, and redirects stay the same in every language.
-- |
-- | Set `RouterOptions.locales` in `src/Router.purs` to turn it on.
module TanStack.Router.Locale
  ( Locales
  , LocalesConfig
  , defineLocales
  , localeCode
  , LocaleRouting
  , localeRouting
  , InstallLocales
  , installLocales
  , Localization
  , RawLocalization
  , localizationFromRaw
  , localeOf
  , localizedHref
  , alternateLinks
  ) where

import Prelude

import Data.Array as Array
import Data.Foldable (find)
import Data.Function.Uncurried (Fn2, runFn2)
import Data.Maybe (Maybe(..), fromMaybe)
import Data.Nullable (Nullable, toMaybe, toNullable)
import Data.String as String
import Data.String.CodeUnits as CU
import Data.String.Regex as Regex
import Data.String.Regex.Flags (noFlags)
import Data.String.Regex.Unsafe (unsafeRegex)
import Effect.Exception.Unsafe (unsafeThrow)
import TanStack.Router.Head (LinkTag, linkTag)

type LocalesConfig locale =
  { code :: locale -> String
  , default :: locale
  , prefixed :: Array locale
  }

-- | The languages of an app. Build it with `defineLocales`.
newtype Locales locale = Locales (LocalesConfig locale)

-- | `code` is the language tag (`"en"`, `"pt-BR"`). It is used for the URL prefix,
-- | `<html lang>`, and `hreflang`. `default` has no prefix.
defineLocales :: forall locale. LocalesConfig locale -> Locales locale
defineLocales = Locales

localeCode :: forall locale. Locales locale -> locale -> String
localeCode (Locales cfg) = cfg.code

-- | `Locales` without its type parameter, as stored in `RouterOptions`.
newtype LocaleRouting = LocaleRouting { default :: String, prefixed :: Array String }

localeRouting :: forall locale. Locales locale -> LocaleRouting
localeRouting (Locales cfg) = LocaleRouting
  { default: cfg.code cfg.default
  , prefixed: map cfg.code cfg.prefixed
  }

-- | Called by the generated `router.js` with the new router and the app's route paths.
foreign import data InstallLocales :: Type

-- | Internal. Throws when a code is empty, repeated, or not a language tag.
installLocales :: LocaleRouting -> InstallLocales
installLocales (LocaleRouting codes) =
  case find (not <<< Regex.test localePattern) allCodes of
    Just invalid -> unsafeThrow ("Invalid locale code " <> show invalid <> ". Use a language tag such as \"en\" or \"pt-BR\".")
    Nothing
      | Array.length (Array.nub allCodes) /= Array.length allCodes ->
          unsafeThrow ("Locale codes must be unique: " <> String.joinWith ", " allCodes)
      | otherwise -> installLocales_ (toNullable <<< split)
  where
  allCodes = Array.cons codes.default codes.prefixed
  split path = Array.findMap (match path) codes.prefixed
  match path code = case CU.stripPrefix (String.Pattern ("/" <> code)) path of
    Just "" -> Just { code, rest: "/" }
    Just rest | CU.startsWith (String.Pattern "/") rest -> Just { code, rest }
    _ -> Nothing

localePattern :: Regex.Regex
localePattern = unsafeRegex "^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$" noFlags

foreign import installLocales_ :: (String -> Nullable { code :: String, rest :: String }) -> InstallLocales

-- | The language and page of the current URL. Route hooks receive it as `localization`.
-- | Components read it with `useLocalization`.
newtype Localization = Localization
  { code :: Nullable String
  , basepath :: String
  , pathname :: String
  , search :: String
  , found :: Boolean
  }

-- | Internal. The TanStack Router callback argument passed on by generated route shims.
foreign import data RawLocalization :: Type

foreign import localizationFromRaw :: RawLocalization -> Localization

-- | The language of the current URL. An unknown prefix is not a language, so it gives the default.
localeOf :: forall locale. Locales locale -> Localization -> locale
localeOf (Locales cfg) (Localization localization) = fromMaybe cfg.default do
  code <- toMaybe localization.code
  find (\locale -> cfg.code locale == code) cfg.prefixed

prefixOf :: forall locale. Locales locale -> locale -> String
prefixOf (Locales cfg) locale
  | cfg.code locale == cfg.code cfg.default = ""
  | otherwise = "/" <> cfg.code locale

-- | The current page in another language, as a root-relative URL with its query string.
-- |
-- | Render it in a plain `<a>`. Changing the language loads a new document, so
-- | loader data in the old language is never reused.
localizedHref :: forall locale. Locales locale -> locale -> Localization -> String
localizedHref locales locale localization@(Localization loc) =
  runFn2 localizedPath_ (prefixOf locales locale) localization <> loc.search

-- | `<link rel="alternate" hreflang>` entries for `HeadMeta.links`: one for each language,
-- | and `x-default` for the default language. `origin` is the public origin of the site
-- | (`"https://example.com"`). Query strings are left out. A 404 page has no alternates.
alternateLinks :: forall locale. Locales locale -> { origin :: String } -> Localization -> Array LinkTag
alternateLinks locales@(Locales cfg) { origin } localization@(Localization loc) =
  if loc.found then
    map (\locale -> alternate (cfg.code locale) locale) ([ cfg.default ] <> cfg.prefixed)
      <> [ alternate "x-default" cfg.default ]
  else []
  where
  normalizedOrigin :: String
  normalizedOrigin = stripTrailingSlashes origin

  stripTrailingSlashes :: String -> String
  stripTrailingSlashes s = case String.stripSuffix (String.Pattern "/") s of
    Just rest -> stripTrailingSlashes rest
    Nothing -> s

  alternate :: String -> locale -> LinkTag
  alternate hrefLang locale = linkTag
    { rel: "alternate"
    , hrefLang
    , href: normalizedOrigin <> runFn2 localizedPath_ (prefixOf locales locale) localization
    }

foreign import localizedPath_ :: Fn2 String Localization String
