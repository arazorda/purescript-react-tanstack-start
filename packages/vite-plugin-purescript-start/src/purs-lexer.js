// Strip PureScript line comments, nested block comments (`{- ... -}`), and optionally
// string/char literals while preserving newlines so line numbers stay accurate.
// Handles 3+ quote triple-quoted strings (`"""...""""`) per PureScript's lexer.

const STRIP_ALL_TOKEN =
  /--+(?![!#$%&*+./<=>?@\\^|~:-])[^\n]*|\{-|"""[\s\S]*?"{3,}|"(?:\\[\s\S]|[^"\\\n])*"|(?<![\w'])'(?:\\.|[^'\\\n])'/g;

const STRIP_COMMENTS_KEEP_STRINGS_TOKEN =
  /--+(?![!#$%&*+./<=>?@\\^|~:-])[^\n]*|\{-|"""[\s\S]*?"{3,}|"(?:\\.|[^"\\\n])*"/g;

export function stripPureScriptCommentsAndStrings(
  source,
  { keepStrings = false, literalPlaceholder = null, throwOnUnterminated = false } = {}
) {
  const token = new RegExp(
    (keepStrings ? STRIP_COMMENTS_KEEP_STRINGS_TOKEN : STRIP_ALL_TOKEN).source,
    "g"
  );
  let result = "";
  let start = 0;
  for (let match; (match = token.exec(source)); ) {
    result += source.slice(start, match.index);
    const lexeme = match[0];
    if (lexeme === "{-") {
      const block = /\{-|-\}/g;
      block.lastIndex = token.lastIndex;
      let depth = 1;
      while (depth > 0) {
        const delimiter = block.exec(source);
        if (!delimiter) {
          if (throwOnUnterminated) throw new Error("Unterminated PureScript comment");
          return result + source.slice(match.index);
        }
        depth += delimiter[0] === "{-" ? 1 : -1;
      }
      token.lastIndex = block.lastIndex;
      result += source.slice(match.index, token.lastIndex).replace(/[^\n]/g, " ");
    } else if (keepStrings && !lexeme.startsWith("--") && !lexeme.startsWith('"""')) {
      result += lexeme;
    } else if (literalPlaceholder !== null && !lexeme.startsWith("--")) {
      result += literalPlaceholder;
    } else {
      result += lexeme.replace(/[^\n]/g, " ");
    }
    start = token.lastIndex;
  }
  return result + source.slice(start);
}
