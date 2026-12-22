-- | The languages of this app. English is served at `/` and French at `/fr`, from the
-- | same route files.
module I18n
  ( Locale(..)
  , Copy
  , locales
  , siteOrigin
  , copy
  ) where

import TanStack.Router (Locales, defineLocales)

data Locale = English | French

locales :: Locales Locale
locales = defineLocales
  { code: case _ of
      English -> "en"
      French -> "fr"
  , default: English
  , prefixed: [ French ]
  }

-- | Public origin used in absolute `hreflang` links.
siteOrigin :: String
siteOrigin = "https://example.com"

type Copy =
  { home :: String
  , about :: String
  , post :: String
  , summaryFor :: String
  , readNext :: String
  , backToHome :: String
  , notFound :: String
  , otherLanguage :: String
  }

copy :: Locale -> Copy
copy = case _ of
  English ->
    { home: "Home"
    , about: "About"
    , post: "Post"
    , summaryFor: "Streamed summary for"
    , readNext: "Read Post #2"
    , backToHome: "Back to Home"
    , notFound: "404 — Not Found"
    , otherLanguage: "Français"
    }
  French ->
    { home: "Accueil"
    , about: "À propos"
    , post: "Article"
    , summaryFor: "Résumé diffusé pour"
    , readNext: "Lire l'article n° 2"
    , backToHome: "Retour à l'accueil"
    , notFound: "404 — Page introuvable"
    , otherLanguage: "English"
    }
