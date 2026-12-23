module TanStack.Start.Cookie
  ( SameSitePolicy(..)
  , CookieOptions
  , RawCookieOptions
  , defaultSecureCookieOptions
  , devCookieOptions
  , encodeCookieOptions
  , parseCookies
  , lookupCookie
  , serializeCookie
  ) where

import Prelude

import Data.Array as Array
import Data.Either (Either(..), note)
import Data.JSDate (JSDate)
import Data.JSDate as JSDate
import Data.Maybe (Maybe(..), fromMaybe, maybe)
import Data.Nullable (Nullable, toMaybe, toNullable)
import Data.String as String
import Data.String.CodeUnits as CU
import Data.String.Regex as Regex
import Data.String.Regex.Flags (global, ignoreCase, noFlags)
import Data.String.Regex.Unsafe (unsafeRegex)
import Foreign.Object (Object)

-- | Exhaustive `SameSite` policy ADT making the browser-invalid combination
-- | `SameSite=None` without `Secure=true` unrepresentable.
data SameSitePolicy
  = SameSiteStrict
  | SameSiteLax
  | SameSiteNoneSecure

derive instance Eq SameSitePolicy

type CookieOptions =
  { httpOnly :: Boolean
  , secure :: Boolean
  , sameSite :: SameSitePolicy
  , path :: String
  , domain :: Maybe String
  , maxAge :: Maybe Int
  , expires :: Maybe JSDate
  , partitioned :: Boolean
  }

-- | Secure cookie defaults (`httpOnly: true`, `secure: true`, `sameSite: SameSiteLax`, `path: "/"`).
defaultSecureCookieOptions :: CookieOptions
defaultSecureCookieOptions =
  { httpOnly: true
  , secure: true
  , sameSite: SameSiteLax
  , path: "/"
  , domain: Nothing
  , maxAge: Nothing
  , expires: Nothing
  , partitioned: false
  }

-- | Cookie defaults for non-HTTPS local development (`secure: false`). Use `defaultSecureCookieOptions` in production.
devCookieOptions :: CookieOptions
devCookieOptions = defaultSecureCookieOptions { secure = false }

type RawCookieOptions =
  { httpOnly :: Boolean
  , secure :: Boolean
  , sameSite :: String
  , path :: String
  , domain :: Nullable String
  , maxAge :: Nullable Int
  , expires :: Nullable JSDate
  , partitioned :: Boolean
  }

secureCookie :: CookieOptions -> Boolean
secureCookie opts = opts.secure || opts.partitioned || opts.sameSite == SameSiteNoneSecure

encodeCookieOptions :: CookieOptions -> RawCookieOptions
encodeCookieOptions opts =
  let
    sameSiteStr = case opts.sameSite of
      SameSiteStrict -> "strict"
      SameSiteLax -> "lax"
      SameSiteNoneSecure -> "none"
  in
    { httpOnly: opts.httpOnly
    , secure: secureCookie opts
    , sameSite: sameSiteStr
    , path: opts.path
    , domain: toNullable opts.domain
    , maxAge: toNullable opts.maxAge
    , expires: toNullable opts.expires
    , partitioned: opts.partitioned
    }

trim :: String -> String
trim = Regex.replace (unsafeRegex "^[ \\t]+|[ \\t]+$" global) ""

-- HTTP token characters for names. Paths may contain spaces but no semicolons.
namePattern :: Regex.Regex
namePattern = unsafeRegex "^[!#$%&'*+.^_`|~0-9A-Za-z-]+$" noFlags

pathPattern :: Regex.Regex
pathPattern = unsafeRegex "^[\\x20-\\x3A\\x3C-\\x7E]*$" noFlags

domainPattern :: Regex.Regex
domainPattern = unsafeRegex ("^[.]?" <> label <> "([.]" <> label <> ")*$") ignoreCase
  where
  label = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?"

type Cookie = { name :: String, value :: String }

-- Strip only HTTP whitespace. Quotes encoded as %22 are part of the value.
parsePair :: String -> Maybe Cookie
parsePair part = do
  eq <- CU.indexOf (String.Pattern "=") part
  let
    name = trim (CU.take eq part)
    value = trim (CU.drop (eq + 1) part)
  if name == "" then Nothing
  else Just { name, value: decodeValue_ (unquote value) }
  where
  unquote s
    | CU.length s >= 2 && CU.take 1 s == "\"" && CU.takeRight 1 s == "\"" = CU.dropRight 1 (CU.drop 1 s)
    | otherwise = s

parseCookies :: String -> Object String
parseCookies = firstValues_ <<< Array.mapMaybe parsePair <<< String.split (String.Pattern ";")

lookupCookie :: String -> String -> Maybe String
lookupCookie name = Array.findMap match <<< String.split (String.Pattern ";")
  where
  match part = do
    cookie <- parsePair part
    if cookie.name == name then Just cookie.value else Nothing

serializeCookie :: String -> String -> CookieOptions -> Either String String
serializeCookie name value opts = do
  let
    lower = String.toLower name
    host = CU.startsWith (String.Pattern "__host-") lower
    secure = secureCookie opts
    domain = fromMaybe "" opts.domain
  unless (Regex.test namePattern name)
    (Left ("Invalid cookie name: " <> name))
  encoded <- note ("Invalid cookie value for: " <> name) (toMaybe (encodeValue_ value))
  when ((host || CU.startsWith (String.Pattern "__secure-") lower) && not secure)
    (Left (name <> " cookies must have the Secure attribute"))
  when (host && opts.path /= "/") (Left "__Host- cookies must have Path=/")
  when (host && domain /= "") (Left "__Host- cookies must not have a Domain attribute")
  unless (domain == "" || Regex.test domainPattern domain)
    (Left ("Invalid cookie domain: " <> domain))
  unless (Regex.test pathPattern opts.path)
    (Left ("Invalid cookie path: " <> opts.path))
  expires <- case opts.expires of
    Nothing -> Right ""
    Just date | JSDate.isValid date -> Right ("; Expires=" <> JSDate.toUTCString date)
    _ -> Left "Invalid cookie expires date"
  pure $ name <> "=" <> encoded
    <> maybe "" (\age -> "; Max-Age=" <> show (clamp 0 34560000 age)) opts.maxAge
    <> attribute "Domain" domain
    <> attribute "Path" opts.path
    <> expires
    <> flag "HttpOnly" opts.httpOnly
    <> flag "Secure" secure
    <> flag "Partitioned" opts.partitioned
    <> "; SameSite=" <> case opts.sameSite of
      SameSiteStrict -> "Strict"
      SameSiteLax -> "Lax"
      SameSiteNoneSecure -> "None"
  where
  attribute key val = if val == "" then "" else "; " <> key <> "=" <> val
  flag key enabled = if enabled then "; " <> key else ""

foreign import firstValues_ :: Array Cookie -> Object String
foreign import encodeValue_ :: String -> Nullable String
foreign import decodeValue_ :: String -> String
