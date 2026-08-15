import {ExternalTokenizer, InputStream, Stack} from "@lezer/lr"
import {
  Comment,
  DocComment,
  LineDirective,
  TrailingSemi,
  QuotedString,
  identifier,
  capitalIdentifier,
  LetOperator,
  AndOperator,
  moduleSegment,
  ExtensionSuffix,
  Operator,
  PrefixOperator,
  HashOperator,
  CharLiteral,
  TypeVariable,
  StringStart,
  StringContent,
  StringEnd,
  Escape
} from "./parser.terms.js"

const enum Ch {
  EOF = -1,
  Tab = 9,
  Newline = 10,
  VTab = 11,
  FormFeed = 12,
  Return = 13,
  Space = 32,
  Bang = 33,
  Quote = 34,
  Hash = 35,
  Dollar = 36,
  Percent = 37,
  Amp = 38,
  Apostrophe = 39,
  ParenL = 40,
  ParenR = 41,
  Star = 42,
  Plus = 43,
  Comma = 44,
  Dash = 45,
  Dot = 46,
  Slash = 47,
  Digit0 = 48,
  Digit7 = 55,
  Digit9 = 57,
  Colon = 58,
  Semicolon = 59,
  Lt = 60,
  Eq = 61,
  Gt = 62,
  Quest = 63,
  At = 64,
  UpperA = 65,
  UpperZ = 90,
  BracketL = 91,
  Backslash = 92,
  BracketR = 93,
  Caret = 94,
  Underscore = 95,
  Backtick = 96,
  LowerA = 97,
  LowerO = 111,
  LowerU = 117,
  LowerX = 120,
  LowerZ = 122,
  BraceL = 123,
  Bar = 124,
  BraceR = 125,
  Tilde = 126
}

// OCaml writes a name out of ASCII and nothing else. A letter outside it is a
// character in a string or a comment, which is where the corpus keeps its
// accents, so widening this would cost more than it bought.
function isIdentifierStart(ch: number) {
  return (
    (ch >= Ch.LowerA && ch <= Ch.LowerZ) ||
    (ch >= Ch.UpperA && ch <= Ch.UpperZ) ||
    ch == Ch.Underscore
  )
}

// A name may end in apostrophes: `x'` and `f''` are ordinary variables, and the
// quote tokenizer never sees those because this one has already read them.
function isIdentifierChar(ch: number) {
  return (
    isIdentifierStart(ch) ||
    (ch >= Ch.Digit0 && ch <= Ch.Digit9) ||
    ch == Ch.Apostrophe
  )
}

function isDigit(ch: number) {
  return ch >= Ch.Digit0 && ch <= Ch.Digit9
}

function isHex(ch: number) {
  return (
    isDigit(ch) ||
    (ch >= Ch.LowerA && ch <= 102) ||
    (ch >= Ch.UpperA && ch <= 70)
  )
}

function isSpace(ch: number) {
  return (
    ch == Ch.Space || ch == Ch.Tab || ch == Ch.Newline || ch == Ch.Return ||
    ch == Ch.VTab || ch == Ch.FormFeed
  )
}

/// The characters an operator is built out of. A name made only of these is a
/// function like any other, which is why `>>=`, `|>` and `+.` need no place in
/// the grammar.
function isOperatorChar(ch: number) {
  switch (ch) {
    case Ch.Bang:
    case Ch.Dollar:
    case Ch.Percent:
    case Ch.Amp:
    case Ch.Star:
    case Ch.Plus:
    case Ch.Dash:
    case Ch.Dot:
    case Ch.Slash:
    case Ch.Colon:
    case Ch.Lt:
    case Ch.Eq:
    case Ch.Gt:
    case Ch.Quest:
    case Ch.At:
    case Ch.Caret:
    case Ch.Bar:
    case Ch.Tilde:
      return true
    default:
      return false
  }
}

// The characters a binding operator may be spelled with. `let*` and `and+` bind
// through a monad, and the set is narrower than an ordinary operator's. A
// percent is missing from it on purpose: `let%lwt` hands the binding to a
// preprocessor and is a `let` with an extension after it, not an operator
// called `let%`.
function isBindingOperatorChar(ch: number) {
  switch (ch) {
    case Ch.Dollar:
    case Ch.Amp:
    case Ch.Star:
    case Ch.Plus:
    case Ch.Dash:
    case Ch.Slash:
    case Ch.Lt:
    case Ch.Eq:
    case Ch.Gt:
    case Ch.At:
    case Ch.Caret:
    case Ch.Bar:
      return true
    default:
      return false
  }
}

function wordAt(input: InputStream, at: number, word: string) {
  for (let i = 0; i < word.length; i++) {
    if (input.peek(at + i) != word.charCodeAt(i)) return false
  }
  return true
}

// ── Comments ──────────────────────────────────────────────────────────────────

/// `(* (* *) *)` is one comment, which is a thing a regular token cannot say:
/// it has to count. A second star opens documentation, which the compiler reads
/// and a theme shows differently from the note somebody left about a
/// workaround, and `(**)` is an empty comment rather than the start of an
/// unterminated doc one.
///
/// A string inside a comment is read as a string, which is OCaml's own rule and
/// not a nicety: `(* the "*)" case *)` ends where its author meant it to, and a
/// comment that stopped at the first star-paren would colour the rest of the
/// file.
export const comments = new ExternalTokenizer((input: InputStream) => {
  if (input.next != Ch.ParenL || input.peek(1) != Ch.Star) return

  input.advance(2)
  const doc = input.next == Ch.Star && input.peek(1) != Ch.ParenR

  for (let depth = 1; depth > 0; ) {
    const ch = input.next
    if (ch == Ch.EOF) break
    if (ch == Ch.ParenL && input.peek(1) == Ch.Star) {
      input.advance(2)
      depth++
    } else if (ch == Ch.Star && input.peek(1) == Ch.ParenR) {
      input.advance(2)
      depth--
    } else if (ch == Ch.Quote) {
      skipString(input)
    } else if (ch == Ch.Apostrophe && characterLength(input) > 0) {
      // A character is lexed inside a comment as it is outside one, which is
      // the whole of what keeps `(* '"' *)` from opening a string and taking
      // the rest of the file with it.
      input.advance(characterLength(input))
    } else if (ch == Ch.BraceL && quotedStringLength(input) > 0) {
      input.advance(quotedStringLength(input))
    } else {
      input.advance()
    }
  }
  input.acceptToken(doc ? DocComment : Comment)
})

/// Reads past a string, from its opening quote to the one that closes it.
function skipString(input: InputStream) {
  input.advance()
  for (;;) {
    const ch = input.next
    if (ch == Ch.EOF) return
    if (ch == Ch.Backslash) {
      input.advance(2)
      continue
    }
    input.advance()
    if (ch == Ch.Quote) return
  }
}

/// A line opening with a hash is the compiler being told where the text came
/// from, or a directive somebody typed at the toplevel. Neither is OCaml, and
/// both are skipped like a comment.
///
/// The column is the whole of the test. `#` is also how a method is called,
/// and a call broken over a line stands indented under what it is calling.
export const directives = new ExternalTokenizer((input: InputStream) => {
  if (input.next != Ch.Hash) return
  const before = input.peek(-1)
  if (before != Ch.EOF && before != Ch.Newline) return

  const after = input.peek(1)
  if (after != Ch.Space && after != Ch.Bang && !isDigit(after) && !isIdentifierStart(after)) {
    return
  }

  while (input.next != Ch.EOF && input.next != Ch.Newline) input.advance()
  input.acceptToken(LineDirective)
})

/// The semicolon that ends a sequence rather than separating one. OCaml lets
/// `begin f (); g (); end` dangle its last separator, and the grammar cannot
/// see that the statement after it is missing until it has read the token that
/// closes the block.
///
/// Every closer a sequence can stand in front of counts, including the ones a
/// list and a record close with, because `M.{a = 1; }` reaches its brace
/// through the rule that reads an index rather than the one that reads a
/// record. So does every word that cannot open an expression: what follows a
/// dangling separator at the end of a module is the next definition.
///
/// `mutable`, `private` and `virtual` are missing from that list on purpose.
/// They open the field a record separates from the last one with the very same
/// character.
const closingWords = [
  "and",
  "constraint",
  "done",
  "end",
  "exception",
  "external",
  "in",
  "inherit",
  "initializer",
  "method",
  "type",
  "val",
  "with"
]

export const semicolons = new ExternalTokenizer((input: InputStream) => {
  if (input.next != Ch.Semicolon || input.peek(1) == Ch.Semicolon) return

  let at = 1
  for (;;) {
    if (isSpace(input.peek(at))) {
      at++
    } else if (input.peek(at) == Ch.ParenL && input.peek(at + 1) == Ch.Star) {
      at += commentLength(input, at)
    } else {
      break
    }
  }

  const next = input.peek(at)
  const closes =
    next == Ch.ParenR ||
    next == Ch.BracketR ||
    next == Ch.BraceR ||
    next == Ch.Bar ||
    next == Ch.Gt ||
    next == Ch.Semicolon ||
    next == Ch.EOF ||
    closingWords.some(word => endsWord(input, at, word))
  if (!closes) return

  input.advance()
  input.acceptToken(TrailingSemi)
})

function endsWord(input: InputStream, at: number, word: string) {
  return wordAt(input, at, word) && !isIdentifierChar(input.peek(at + word.length))
}

/// The length of the comment at `at`, counted the same way the tokenizer above
/// counts one.
function commentLength(input: InputStream, at: number) {
  let pos = at + 2
  for (let depth = 1; depth > 0; ) {
    const ch = input.peek(pos)
    if (ch == Ch.EOF) break
    if (ch == Ch.ParenL && input.peek(pos + 1) == Ch.Star) {
      pos += 2
      depth++
    } else if (ch == Ch.Star && input.peek(pos + 1) == Ch.ParenR) {
      pos += 2
      depth--
    } else {
      pos++
    }
  }
  return pos - at
}

// ── Quoted strings ────────────────────────────────────────────────────────────

/// The length of the quoted string at the cursor, or zero where there is none.
/// `{|a|}` holds its text with nothing escaped, `{sql|a|sql}` says which reader
/// it is meant for, and `{%html|a|}` hands it to a preprocessor.
function quotedStringLength(input: InputStream) {
  if (input.next != Ch.BraceL) return 0

  let at = 1
  if (input.peek(at) == Ch.Percent) {
    at++
    if (input.peek(at) == Ch.Percent) at++
    if (!isIdentifierStart(input.peek(at))) return 0
    while (isIdentifierChar(input.peek(at)) || input.peek(at) == Ch.Dot) at++
    if (input.peek(at) == Ch.Space) at++
  }

  let id = ""
  while (isLowercase(input.peek(at)) || input.peek(at) == Ch.Underscore) {
    id += String.fromCharCode(input.peek(at))
    at++
  }
  if (input.peek(at) != Ch.Bar) return 0
  at++

  const closer = "|" + id + "}"
  for (;;) {
    const ch = input.peek(at)
    if (ch == Ch.EOF) return at
    if (ch == Ch.Bar && wordAt(input, at, closer)) return at + closer.length
    at++
  }
}

function isLowercase(ch: number) {
  return ch >= Ch.LowerA && ch <= Ch.LowerZ
}

export const quoted = new ExternalTokenizer((input: InputStream) => {
  const length = quotedStringLength(input)
  if (length > 0) {
    input.advance(length)
    input.acceptToken(QuotedString)
  }
})

// ── Names ─────────────────────────────────────────────────────────────────────

/// OCaml spells a module and a constructor `Foo` and everything else `foo`, and
/// a word is sorted by the case of its first letter. The distinction is the
/// whole of what lets a constructor pattern be told from the name it binds:
/// `Some x` matches, and `some x` would be a function nobody may write there.
///
/// A capitalised word with a dot against it is a module and can be nothing
/// else, so it is read as its own token. That is what tells `Some x` from
/// `Set.empty` without asking the grammar, which cannot see the dot in time.
/// A space before the dot is legal and rare, and costs the word its colour
/// rather than its parse.
///
/// `let*` and `and+` are read here too. A binding operator is one word with the
/// keyword in front of it, and reading the two apart would leave the grammar
/// with a `let` whose name was an operator.
export const names = new ExternalTokenizer((input: InputStream) => {
  if (!isIdentifierStart(input.next)) return

  const upper = input.next >= Ch.UpperA && input.next <= Ch.UpperZ

  let length = 0
  while (isIdentifierChar(input.peek(length))) length++

  // A lone underscore is the wildcard, which the grammar has a token of its
  // own for. `_x` and `__` are names like any other.
  if (length == 1 && input.next == Ch.Underscore) return

  if (!upper && isBindingOperatorChar(input.peek(length))) {
    const binding = length == 3 && wordAt(input, 0, "let")
      ? LetOperator
      : length == 3 && wordAt(input, 0, "and")
        ? AndOperator
        : 0
    if (binding) {
      let at = length
      while (isOperatorChar(input.peek(at))) at++
      input.advance(at)
      return input.acceptToken(binding)
    }
  }

  input.advance(length)
  if (!upper) return input.acceptToken(identifier)
  input.acceptToken(input.next == Ch.Dot ? moduleSegment : capitalIdentifier)
})

// ── Extensions on a keyword ───────────────────────────────────────────────────

/// `let%lwt`, `match%bind` and `for%map` hand the thing they open to a
/// preprocessor. The percent is an ordinary operator everywhere else, so the
/// question is asked of the parser: the grammar puts this token after a keyword
/// and nowhere else, and `a % b` never reaches a state that can shift it.
export const extensions = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (input.next != Ch.Percent) return
  if (!isIdentifierChar(input.peek(-1))) return
  if (!stack.canShift(ExtensionSuffix)) return

  let at = 1
  if (input.peek(at) == Ch.Percent) at++
  if (!isIdentifierStart(input.peek(at))) return
  while (isIdentifierChar(input.peek(at))) at++
  while (input.peek(at) == Ch.Dot && isIdentifierStart(input.peek(at + 1))) {
    at++
    while (isIdentifierChar(input.peek(at))) at++
  }
  input.advance(at)
  input.acceptToken(ExtensionSuffix)
})

// ── Operators ─────────────────────────────────────────────────────────────────

// Everything OCaml reserves out of the characters an operator is made of. A run
// matching one of these exactly is punctuation and is left to the grammar,
// which has a rule expecting it; anything else is somebody's function.
//
// The check is on the whole run rather than its first characters, which is what
// tells `=` from `==` and `<` from `<-`. OCaml reads an operator to its end for
// the same reason, and it is why `a <= b` is one comparison rather than an
// assignment written backwards.
//
// `*` and `=` and `<` are on this list and are also functions in the standard
// library, so the grammar names them where an operator may stand. Nothing else
// on the list can be applied to anything.
const reservedOperators = new Set([
  "!", "&", "*", "+=", ":", "::", ":=", ":>", ".", "..", "->", "<", "<-", "=",
  ">", "?", "#", "|", "~"
])

/// A run beginning with `!` is always prefix, and so is one beginning with `~`
/// or `?` that carries something after it. OCaml decides this in its lexer, and
/// deciding it here saves the grammar from weighing a prefix reading against an
/// infix one at every operator in the file.
///
/// `!=` is the exception the language wrote down: it looks like a prefix symbol
/// and is reserved as an infix one.
function prefixOperator(text: string) {
  if (text == "!=") return false
  if (text[0] == "!") return true
  return (text[0] == "~" || text[0] == "?") && text.length > 1
}

/// An operator may open with a hash, which is the one operator character the
/// run below will not take: a lone `#` calls a method and the grammar has a
/// rule waiting for it. A hash with anything after it is somebody's function,
/// and js_of_ocaml is where most of them come from: `o##m` calls a method on a
/// JavaScript object and `o##.f` reads one of its fields.
export const hashOperators = new ExternalTokenizer((input: InputStream) => {
  if (input.next != Ch.Hash) return
  if (!isHashOperatorChar(input.peek(1))) return

  let length = 1
  while (isHashOperatorChar(input.peek(length))) length++
  input.advance(length)
  input.acceptToken(HashOperator)
})

function isHashOperatorChar(ch: number) {
  return ch == Ch.Hash || isOperatorChar(ch)
}

export const operators = new ExternalTokenizer((input: InputStream) => {
  if (!isOperatorChar(input.next)) return

  let length = 0,
    text = ""
  while (isOperatorChar(input.peek(length))) {
    text += String.fromCharCode(input.peek(length))
    length++
  }

  if (reservedOperators.has(text)) return

  // `>}` closes a copied object and `>]` a variant type, and each is written
  // with no space in it. The comparison operator is the same character, so the
  // run stops short of a bracket it would otherwise take.
  if (text == ">" && (input.peek(1) == Ch.BraceR || input.peek(1) == Ch.BracketR)) return

  input.advance(length)
  input.acceptToken(prefixOperator(text) ? PrefixOperator : Operator)
})

// ── Apostrophes ───────────────────────────────────────────────────────────────

/// One apostrophe, two meanings. `'a'` is a character and `'a` names a type
/// variable, and they are told apart by reading forward for the closing quote.
/// A name that ends in one has already been read by the tokenizer above, so
/// `x'` never arrives here.
export const quotes = new ExternalTokenizer((input: InputStream) => {
  if (input.next != Ch.Apostrophe) return

  const length = characterLength(input)
  if (length > 0) {
    input.advance(length)
    return input.acceptToken(CharLiteral)
  }

  // The quote and the name it marks are two tokens to OCaml, so whitespace may
  // stand between them and the compiler still reads one type variable. A
  // character literal is ruled out above, and `' '` is a character rather than
  // a variable, so nothing is lost by allowing the space.
  let at = 1
  while (input.peek(at) == Ch.Space || input.peek(at) == Ch.Tab) at++
  if (isIdentifierStart(input.peek(at))) {
    while (isIdentifierChar(input.peek(at))) at++
    input.advance(at)
    input.acceptToken(TypeVariable)
  }
})

/// The length of the character literal at the cursor, or zero where the
/// apostrophe opens something else.
function characterLength(input: InputStream) {
  if (input.peek(1) == Ch.Backslash) {
    const length = escapeLength(input, 1) + 1
    return input.peek(length) == Ch.Apostrophe ? length + 1 : 0
  }
  const next = input.peek(1)
  if (next == Ch.EOF || next == Ch.Newline || next == Ch.Apostrophe) return 0
  return input.peek(2) == Ch.Apostrophe ? 3 : 0
}

/// The length of the escape beginning at `at`, counted from the backslash.
/// `\n` is two characters, `\255` and `\xff` and `\o377` run on, and `\u{1F600}`
/// runs to its brace.
function escapeLength(input: InputStream, at: number) {
  const kind = input.peek(at + 1)
  if (kind == Ch.LowerX) {
    let length = 2
    while (isHex(input.peek(at + length))) length++
    return length
  }
  if (kind == Ch.LowerO) {
    let length = 2
    while (input.peek(at + length) >= Ch.Digit0 && input.peek(at + length) <= Ch.Digit7) {
      length++
    }
    return length
  }
  if (kind == Ch.LowerU && input.peek(at + 2) == Ch.BraceL) {
    let length = 3
    while (isHex(input.peek(at + length))) length++
    return input.peek(at + length) == Ch.BraceR ? length + 1 : length
  }
  if (isDigit(kind)) {
    let length = 1
    while (isDigit(input.peek(at + length))) length++
    return length
  }
  return 2
}

// ── Strings ───────────────────────────────────────────────────────────────────

/// A string is read in pieces so an escape can be given a colour of its own.
/// Where it stands is asked of the parser rather than remembered here: the
/// content token is shiftable only inside a string, so `canShift` says whether
/// the cursor is in one.
///
/// Declared as a fallback tokenizer, which is what lets it run at all. Lezer
/// stops at the first tokenizer that reads something the parser can use, and
/// inside a string, where a run of letters looks like a name to anything that
/// does not know better, the name tokenizer always reads something.
export const strings = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (stack.canShift(StringContent)) {
    if (input.next == Ch.Quote) {
      input.advance()
      return input.acceptToken(StringEnd)
    }
    if (input.next == Ch.EOF) return input.acceptToken(StringEnd)
    if (input.next == Ch.Backslash) {
      // A backslash at the end of a line joins it to the next, and the spaces
      // that indent the continuation are not part of the string.
      if (isLineBreak(input.peek(1))) {
        let at = 1
        while (isSpace(input.peek(at))) at++
        input.advance(at)
        return input.acceptToken(Escape)
      }
      input.advance(escapeLength(input, 0))
      return input.acceptToken(Escape)
    }

    let read = 0
    for (;;) {
      const ch = input.next
      if (ch == Ch.EOF || ch == Ch.Quote || ch == Ch.Backslash) break
      input.advance()
      read++
    }
    if (read) input.acceptToken(StringContent)
    return
  }

  if (input.next != Ch.Quote) return
  input.advance()
  input.acceptToken(StringStart)
}, {fallback: true})

function isLineBreak(ch: number) {
  return ch == Ch.Newline || ch == Ch.Return
}
