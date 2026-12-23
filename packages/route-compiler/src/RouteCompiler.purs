-- | The plugin uses plain records, nullable fields and callbacks at the boundary.
-- | No compiler-specific representation of Either or Maybe escapes into Vite.
module RouteCompiler (module Path, planRoute, resolveContexts, renderRoutes) where

import Prelude

import Data.Array as Array
import Data.Either (Either(..), either)
import Data.Foldable (any, foldr)
import Data.Map as Map
import Data.Maybe (Maybe(..), fromMaybe, isJust, maybe)
import Data.Nullable (Nullable, toMaybe)
import Data.String (Pattern(..), contains, joinWith, split, toUpper)
import Data.String.CodeUnits as CU
import Data.String.Regex as RE
import Data.String.Regex.Flags (global, noFlags)
import Data.String.Regex.Unsafe (unsafeRegex)
import Data.Traversable (sequence, traverse)
import Data.Tuple (Tuple(..))
import RouteCompiler.Path (parseRouteSegment, rankedRoutePaths) as Path
import RouteCompiler.Path (Path, plan)

type ContextFields r =
  ( moduleName :: String, isOpenRow :: Boolean, hasSsrType :: Boolean | r )

type Context = Record (ContextFields ( key :: String ))

type Route =
  { moduleName :: String
  , segments :: Array String
  , handleName :: String
  , isRoot :: Boolean
  , isLayout :: Boolean
  , routeId :: String
  , routePath :: String
  , params :: Array String
  , searchModule :: Nullable String
  , ssrMode :: Nullable String
  , ownContext :: Nullable (Record (ContextFields ()))
  , ancestorContexts :: Array Context
  }

planRoute :: (String -> Path) -> Array String -> Nullable String -> Path
planRoute bad segments pattern = either bad identity (plan segments (toMaybe pattern))

-- Follow effective IDs, including pathless layouts and relocated routes. An index
-- inherits the route at the same URL without its trailing slash.
ancestors :: Array Route -> Route -> Array Route
ancestors routes =
  let byId = Map.fromFoldable $ map (\r -> Tuple r.routeId r) routes
      root = Array.filter _.isRoot routes
  in \r -> if r.isRoot then [] else
    let parts = Array.filter (_ /= "") (split (Pattern "/") r.routeId)
        end = Array.length parts - if CU.takeRight 1 r.routeId == "/" then 0 else 1
        parent n = Map.lookup ("/" <> joinWith "/" (Array.take n parts)) byId
    in root <> if end < 1 then [] else Array.mapMaybe parent (Array.range 1 end)

own :: Route -> Maybe Context
own r = map (\c ->
  { key: joinWith "." r.segments
  , moduleName: c.moduleName
  , isOpenRow: c.isOpenRow
  , hasSsrType: c.hasSsrType
  }) (toMaybe r.ownContext)

resolveContexts :: Array Route -> Array (Array Context)
resolveContexts routes =
  let parents = ancestors routes
  in map (Array.mapMaybe own <<< parents) routes

alias :: Context -> String
alias c = "Ctx" <> RE.replace (unsafeRegex "[^A-Za-z0-9]" global) "" c.key

contextType :: Array Context -> Either String String
contextType = foldr layer (Right "()")
  where
  layer c inner = do
    rest <- inner
    let name = alias c <> ".Context"
    if c.isOpenRow then pure $ "(" <> name <> " " <> rest <> ")"
    else if rest == "()" then pure name
    else Left $ "[vite-plugin-purescript-start] Nested layout context " <> c.moduleName
      <> " must be an open row synonym `type Context r = ( ... | r )` so nested layouts compose cleanly."

-- Prefer the closest explicit restriction. A companion SSR type is only a
-- fallback, and cannot override an explicit restriction further up the tree.
inheritedMode :: Array Route -> Either String String
inheritedMode parents = go (Array.reverse parents)
  where
  fallback = fromMaybe "SSRFull" $ map (\c -> alias c <> ".SSR")
    (Array.find _.hasSsrType (Array.mapMaybe own (Array.reverse parents)))
  go rs = case Array.uncons rs of
    Nothing -> Right fallback
    Just { head, tail } -> case toMaybe head.ssrMode of
      Nothing | not head.isRoot -> Left $ "Cannot infer SSR for " <> head.moduleName
        <> ". Bind its generated handle directly, with an optional inline restrictSSR or restrictLayoutSSR."
      Just mode | mode /= "inherit" -> Right mode
      _ -> go tail

searchAlias :: Route -> String
searchAlias r = "Search" <> toUpper (CU.take 1 r.handleName) <> CU.drop 1 r.handleName

handleType :: Route -> String
handleType r
  | r.isRoot = "RootHandle"
  | r.isLayout = "LayoutHandle"
  | otherwise = "RouteHandle"

constructor :: Route -> String
constructor r = "unsafe" <> handleType r <> if isJust (toMaybe r.searchModule) then "WithSearch" else ""

paramsRow :: Array String -> String
paramsRow [] = "()"
paramsRow params = "( " <> joinWith ", " (map field params) <> " )"
  where
  -- Preserve case-sensitive TanStack keys such as $Slug as quoted row labels.
  field name = (if RE.test (unsafeRegex "^[A-Z]" noFlags) name then show name else name) <> " :: String"

declaration :: Route -> String -> Either String String
declaration r mode = do
  parent <- contextType r.ancestorContexts
  local <- contextType $ maybe [] Array.singleton (own r)
  let search = isJust (toMaybe r.searchModule)
      searchType = if search then searchAlias r <> ".Search" else "Unit"
      url = if r.isLayout then r.routeId else r.routePath
      args = if r.isRoot then [ searchType ] else [ show url, paramsRow r.params, searchType, parent ]
      ids = if r.isRoot then [] else if r.isLayout then [ show r.routeId ] else [ show r.routeId, show url ]
      codec = if search then [ searchAlias r <> ".searchCodec" ] else []
  pure $ joinWith " " ([ r.handleName, "::", handleType r ] <> args <> [ local, mode ])
    <> "\n" <> joinWith " " ([ r.handleName, "=", constructor r ] <> ids <> codec) <> "\n"

render :: Array Route -> Either String String
render routes = do
  let parents = ancestors routes
  modes <- traverse (inheritedMode <<< parents) routes
  declarations <- sequence (Array.zipWith declaration routes modes)
  let imports = Array.nub $ map handleType routes <> Array.filter (not <<< contains (Pattern ".")) modes <> map constructor routes
      units = if any (\r -> toMaybe r.searchModule == Nothing) routes then [ "import Data.Unit (Unit)" ] else []
      router = if Array.null imports then [] else [ "import TanStack.Router.Route (" <> joinWith ", " imports <> ")" ]
      search = Array.mapMaybe (\r -> map (\name -> "import " <> name <> " as " <> searchAlias r) (toMaybe r.searchModule)) routes
      contexts = Array.mapMaybe own routes
      contextImports = map (\c -> "import " <> c.moduleName <> " as " <> alias c) contexts
  pure $ joinWith "\n" $
    [ "-- | AUTO-GENERATED BY vite-plugin-purescript-start — DO NOT EDIT", "module Generated.Routes where", "" ]
    <> units <> router <> search <> contextImports <> [ "" ] <> declarations

renderRoutes :: (String -> String) -> Array Route -> String
renderRoutes bad = either bad identity <<< render
