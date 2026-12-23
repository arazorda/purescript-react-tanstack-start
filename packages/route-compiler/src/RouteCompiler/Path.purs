module RouteCompiler.Path (Segment, Path, parseRouteSegment, plan, rankedRoutePaths) where

import Prelude

import Data.Array as Array
import Data.Array.NonEmpty as NEA
import Data.Either (Either(..))
import Data.Maybe (Maybe(..), maybe)
import Data.Nullable (Nullable, notNull, null, toMaybe)
import Data.String (Pattern(..), Replacement(..), joinWith, replaceAll, split, toLower)
import Data.String.CodeUnits as CU
import Data.String.Regex as RE
import Data.String.Regex.Flags (global, noFlags)
import Data.String.Regex.Unsafe (unsafeRegex)
import Data.Traversable (traverse)

type Segment =
  { kind :: String, filePart :: String, idPart :: String, urlPart :: String, param :: Nullable String }

type Path =
  { params :: Array String
  , routeId :: String
  , routePath :: String
  , tanstackRelFile :: String
  , handleName :: String
  , isLayout :: Boolean
  , isRoot :: Boolean
  }

matches :: String -> String -> Boolean
matches re = RE.test (unsafeRegex re noFlags)

lowerFirst :: String -> String
lowerFirst s = toLower (CU.take 1 s) <> CU.drop 1 s

kebab :: String -> String
kebab = toLower
  <<< RE.replace (unsafeRegex "([A-Z]+)([A-Z][a-z])" global) "$1-$2"
  <<< RE.replace (unsafeRegex "([a-z0-9])([A-Z])" global) "$1-$2"

parseRouteSegment :: String -> Segment
parseRouteSegment s = case unit of
  _
    | s == "Root" -> segment "root" "__root" "__root__" "" null
    | s == "Index" -> segment "index" "index" "" "" null
    | s == "Splat" -> segment "splat" "$" "$" "$" (notNull "_splat")
    | matches "^Param[A-Z]" s ->
        let name = lowerFirst (CU.drop 5 s)
            token = "$" <> name
        in segment "param" token token token (notNull name)
    | matches "^Layout[A-Z]" s ->
        let name = "_" <> kebab (CU.drop 6 s)
        in segment "layout" name name "" null
    | otherwise -> segment "static" (kebab s) (kebab s) (kebab s) null
  where
  segment kind filePart idPart urlPart param = { kind, filePart, idPart, urlPart, param }

-- Escaping keeps the public URL intact. The normal handle collision check also
-- catches a literal Class_ route alongside Class.
handle :: Array String -> String
handle segments =
  let name = lowerFirst $ joinWith "" $ map stripParam segments
  in if Array.elem name keywords then name <> "_" else name
  where
  stripParam s = if matches "^Param[A-Z]" s then CU.drop 5 s else s
  keywords = split (Pattern " ")
    "ado case class data derive do else false forall foreign if import in infix infixl infixr instance let module newtype of then true type where"

type Part = { params :: Array String, file :: String, id :: String, url :: String }

-- Inline params need braces for TanStack, and dots must be escaped only in filenames.
customPart :: String -> String -> Either String Part
customPart pattern s = case unit of
  _
    | s == "$" -> Right { params: [ "_splat" ], file: "$", id: "$", url: "$" }
    | matches "[{}]" (RE.replace braced "" base) -> invalid "braces may only wrap parameter names like \"{$slug}\"."
    | matches "\\$" (RE.replace tokens "" base) -> invalid "\"$\" must introduce a valid parameter name like \"$slug\" or \"{$slug}\" (or be a standalone \"$\" splat segment)."
    | otherwise -> Right
        { params: maybe [] (Array.mapMaybe (map name) <<< NEA.toArray) (RE.match tokens base)
        , file: replaceAll (Pattern ".") (Replacement "[.]") routeId
        , id: routeId
        , url: if pathless then "" else normalized
        }
  where
  invalid msg = Left $ "Invalid routePattern " <> show pattern <> ": " <> msg
  pathless = matches "^_." s
  breakout = not pathless && matches "^.+_$" s
  base = if breakout then CU.dropRight 1 s else s
  braced = unsafeRegex "\\{\\$[A-Za-z][A-Za-z0-9_]*\\}" global
  tokens = unsafeRegex "\\{\\$[A-Za-z][A-Za-z0-9_]*\\}|\\$[A-Za-z][A-Za-z0-9_]*" global
  name = RE.replace (unsafeRegex "[{}$]" global) ""
  normalized
    | matches "^\\$[A-Za-z][A-Za-z0-9_]*$" base = base
    | otherwise = RE.replace' tokens (\token _ -> "{$" <> name token <> "}") base
  routeId = normalized <> if breakout then "_" else ""

plan :: Array String -> Maybe String -> Either String Path
plan segments pattern = do
  let parsed = map parseRouteSegment segments
      endsWith kind = map _.kind (Array.last parsed) == Just kind
      isRoot = segments == [ "Root" ]
      isLayout = endsWith "layout"
  parts <- case pattern of
    Nothing -> pure $ map conventional parsed
    Just p
      | not (matches "^/" p) || matches "[\\s?#*\\\\<>:\"|]" p ->
          Left $ "Invalid routePattern " <> show p <> ": must start with \"/\" and contain no whitespace or invalid URL/path characters."
      | isRoot || isLayout ->
          Left $ "routePattern is not supported on " <> (if isRoot then "Routes.Root" else "Layout*") <> " modules."
      | otherwise -> traverse (customPart p) $ Array.filter (_ /= "") $ split (Pattern "/") p
  let params = Array.concatMap _.params parts
      join field = joinWith "/" (Array.filter (_ /= "") (map field parts))
      ids = join _.id
      index = maybe (endsWith "index") (matches "/$") pattern
      routeId = if isRoot then "__root__" else "/" <> ids <> if index && ids /= "" then "/" else ""
      routePath = if isRoot || isLayout then routeId else "/" <> join _.url
      file = join _.file
      tanstackRelFile
        | file == "" = "index.tsx"
        | pattern /= Nothing && index = file <> "/index.tsx"
        | otherwise = file <> ".tsx"
  if Array.nub params /= params then
    Left $ "Duplicate parameter name in " <> maybe "route" (\p -> "routePattern " <> show p) pattern <> ": " <> joinWith ", " params <> "."
  else pure { params, routeId, routePath, tanstackRelFile, handleName: handle segments, isRoot, isLayout }
  where
  conventional s =
    { params: maybe [] Array.singleton (toMaybe s.param), file: s.filePart, id: s.idPart, url: s.urlPart }

-- A static path wins over an inline param, a bare param, then a splat.
rankedRoutePaths
  :: forall r
   . Array { isRoot :: Boolean, isLayout :: Boolean, routePath :: String, isApi :: Boolean | r }
  -> Array { path :: String, api :: Boolean }
rankedRoutePaths = map (\r -> { path: r.routePath, api: r.isApi })
  <<< Array.sortWith (map rank <<< split (Pattern "/") <<< _.routePath)
  <<< Array.filter (\r -> not r.isRoot && not r.isLayout)
  where
  rank "$" = 3
  rank s
    | matches "^\\$[A-Za-z0-9_]+$|^\\{\\$[A-Za-z0-9_]+\\}$" s = 2
    | matches "\\$" s = 1
    | otherwise = 0
