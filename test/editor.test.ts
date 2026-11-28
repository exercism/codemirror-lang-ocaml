// The grammar tests prove the tree is right. These prove the things a tree is
// for: that the highlighter attaches tags to it, that the indenter knows where
// a body sits, and that a body folds. A styleTags entry naming a node that does
// not exist is the classic silent failure here, so it is worth a test that
// looks at the classes rather than at the tree.

import {test} from "node:test"
import assert from "node:assert"
import {ocaml, ocamlLanguage} from "../dist/index.js"
import {highlightTree, tagHighlighter, tags as t} from "@lezer/highlight"
import {EditorState} from "@codemirror/state"
import {getIndentation, foldable} from "@codemirror/language"
import {readFileSync} from "fs"
import {fileURLToPath} from "url"
import {dirname, join} from "path"

const here = dirname(fileURLToPath(import.meta.url))

const probe = tagHighlighter([
  {tag: t.moduleKeyword, class: "moduleKeyword"},
  {tag: t.definitionKeyword, class: "definitionKeyword"},
  {tag: t.controlKeyword, class: "controlKeyword"},
  {tag: t.modifier, class: "modifier"},
  {tag: t.string, class: "string"},
  {tag: t.escape, class: "escape"},
  {tag: t.special(t.variableName), class: "special"},
  {tag: t.integer, class: "number"},
  {tag: t.float, class: "number"},
  {tag: t.character, class: "character"},
  {tag: t.bool, class: "bool"},
  {tag: t.blockComment, class: "comment"},
  {tag: t.docComment, class: "docComment"},
  {tag: t.meta, class: "meta"},
  {tag: t.special(t.meta), class: "metaName"},
  {tag: t.typeName, class: "typeName"},
  {tag: t.namespace, class: "namespace"},
  {tag: t.className, class: "className"},
  {tag: t.definition(t.typeName), class: "typeDefinition"},
  {tag: t.definition(t.namespace), class: "namespaceDefinition"},
  {tag: t.definition(t.function(t.variableName)), class: "functionDefinition"},
  {tag: t.definition(t.function(t.propertyName)), class: "methodDefinition"},
  {tag: t.definition(t.propertyName), class: "paramDefinition"},
  {tag: t.definition(t.variableName), class: "definition"},
  {tag: t.function(t.variableName), class: "functionCall"},
  {tag: t.propertyName, class: "propertyName"},
  {tag: t.variableName, class: "variableName"},
  {tag: t.operator, class: "operator"},
  {tag: t.definitionOperator, class: "definitionOperator"},
  {tag: t.typeOperator, class: "typeOperator"},
  {tag: t.derefOperator, class: "deref"},
  {tag: t.separator, class: "separator"},
  {tag: t.punctuation, class: "punctuation"},
  {tag: t.paren, class: "paren"},
  {tag: t.squareBracket, class: "squareBracket"},
  {tag: t.brace, class: "brace"}
])

/// Every (text, class) pair the highlighter produces for `source`.
function classify(source: string) {
  const tree = ocamlLanguage.parser.parse(source)
  const found: [string, string][] = []
  highlightTree(tree, probe, (from, to, classes) => {
    found.push([source.slice(from, to), classes])
  })
  return found
}

/// Whether `text` was given `cls` somewhere in `source`.
function tagged(source: string, text: string, cls: string) {
  return classify(source).some(([found, classes]) => found === text && classes === cls)
}

function assertTagged(source: string, text: string, cls: string) {
  assert.ok(
    tagged(source, text, cls),
    `expected ${JSON.stringify(text)} to be ${cls} in ${JSON.stringify(source)}, got ` +
      JSON.stringify(classify(source).filter(([found]) => found === text))
  )
}

test("keywords are told apart by what they do", () => {
  assertTagged("open Printf", "open", "moduleKeyword")
  assertTagged("include Set.Make (String)", "include", "moduleKeyword")
  assertTagged("module M = N", "module", "moduleKeyword")
  assertTagged("let x = 1", "let", "definitionKeyword")
  assertTagged("let rec f x = x", "rec", "definitionKeyword")
  assertTagged("let x = let y = 1 in y", "in", "definitionKeyword")
  assertTagged("type t = int", "type", "definitionKeyword")
  assertTagged("exception E", "exception", "definitionKeyword")
  assertTagged("let f = fun x -> x", "fun", "definitionKeyword")
  assertTagged("let f = function _ -> 1", "function", "definitionKeyword")
  assertTagged("let x = if a then b else c", "if", "controlKeyword")
  assertTagged("let x = if a then b else c", "else", "controlKeyword")
  assertTagged("let x = match a with _ -> 1", "match", "controlKeyword")
  assertTagged("let x = try a with _ -> 1", "try", "controlKeyword")
  assertTagged("let x = while a do b done", "while", "controlKeyword")
  assertTagged("let x = for i = 0 to n do f i done", "for", "controlKeyword")
  assertTagged("let x = lazy a", "lazy", "controlKeyword")
})

test("modifiers are modifiers", () => {
  assertTagged("type t = {mutable x : int}", "mutable", "modifier")
  assertTagged("class c = object val private x = 1 end", "private", "modifier")
  assertTagged("let f = function x as y -> y", "as", "modifier")
})

test("literals", () => {
  assertTagged("let x = 42", "42", "number")
  assertTagged("let x = 0x2a", "0x2a", "number")
  assertTagged("let x = 3.14", "3.14", "number")
  assertTagged("let x = 'c'", "'c'", "character")
  assertTagged("let x = true", "true", "bool")
  assertTagged("let f = function _ -> 1", "_", "special")
})

test("strings, escapes and the quoted kind", () => {
  assertTagged('let s = "hi"', '"hi"', "string")
  assertTagged('let s = "a\\nb"', "\\n", "escape")
  assertTagged("let s = {|raw \\n|}", "{|raw \\n|}", "string")
  assertTagged("let s = {sql|select 1|sql}", "{sql|select 1|sql}", "string")
})

test("comments, including the nested and documented kinds", () => {
  assertTagged("(* note *) let x = 1", "(* note *)", "comment")
  assertTagged("(* a (* b *) c *) let x = 1", "(* a (* b *) c *)", "comment")
  assertTagged("(** doc *) let x = 1", "(** doc *)", "docComment")

  // A comment holds a string so that `(* the "*)" case *)` ends where its
  // author meant it to, and the string it holds is still a comment.
  assertTagged('(* the "*)" case *) let x = 1', '(* the "*)" case *)', "comment")
})

test("definitions are told from uses", () => {
  assertTagged("type point = int", "point", "typeDefinition")
  assertTagged("module type S = sig end", "S", "namespaceDefinition")
  assertTagged("let compute x = x", "compute", "functionDefinition")
  assertTagged("let total = 1", "total", "definition")
  assertTagged("class c = object method value = 1 end", "value", "methodDefinition")
  assertTagged("let f ~size = size", "size", "paramDefinition")
  assertTagged("let f x = x", "x", "definition")
  assertTagged("type t = {width : int}", "width", "propertyName")
  assertTagged("let x : string = y", "string", "typeName")
  assertTagged("let x : 'a list = y", "'a", "typeName")
  assertTagged("let x = y", "y", "variableName")
})

// A capitalised word is a module or a constructor, and OCaml spells the two the
// same. The dot that follows one of them is the whole of the difference, which
// is why it is read in the tokenizer rather than guessed at here.
test("a capitalised word is told from a module by the dot after it", () => {
  assertTagged("let x = Some y", "Some", "className")
  assertTagged("type t = Circle", "Circle", "className")
  assertTagged("let x = `Red", "`Red", "className")
  assertTagged("let f = function Path.Pdot y -> y", "Pdot", "className")
  assertTagged("let x = List.map", "List", "namespace")
  assertTagged("let x = Printf.printf", "Printf", "namespace")
  assertTagged("open Printf", "Printf", "namespace")
  assertTagged("module M = Set.Make (String)", "Make", "namespace")
  assertTagged("module M = Set.Make (String)", "String", "namespace")
  assertTagged("module Counter = M", "Counter", "namespaceDefinition")
})

test("a record copies from a variable and writes to a field", () => {
  assertTagged("let m p = {p with x = 1}", "p", "variableName")
  assertTagged("let m p = {p with x = 1}", "x", "propertyName")
})

test("attributes and extensions are notes to a compiler pass", () => {
  const name = "meta metaName variableName"
  assertTagged("let f x = x [@inline never]", "inline", name)
  assertTagged("type t = int [@@deriving sexp]", "deriving", name)
  assertTagged('[@@@warning "-32"]', "warning", name)
  assertTagged("let x = [%blob]", "blob", name)

  // The payload keeps whatever colour the code inside it earned, under the
  // meta the whole attribute carries.
  assertTagged("let f x = x [@inline never]", "never", "meta variableName")
})

test("a preprocessor's suffix is part of the keyword it follows", () => {
  assertTagged("let%lwt x = f () in x", "%lwt", "metaName")
})

test("operators, including the ones the language never declared", () => {
  assertTagged("let x = a + b", "+", "operator")
  assertTagged("let x = a *. b", "*.", "operator")
  assertTagged("let x = a >>= b", ">>=", "operator")
  assertTagged("let x = a * b", "*", "operator")
  assertTagged("let x = a land b", "land", "operator")
  assertTagged("let x = !r", "!", "operator")
  assertTagged("let x = r := 1", ":=", "operator")
  assertTagged("let x = 1", "=", "definitionOperator")
  assertTagged("let f = fun x -> x", "->", "definitionOperator")
  assertTagged("let f o = o#m", "#", "deref")
  assertTagged("let x = a.b", ".", "deref")
  assertTagged("let x = (a :> b)", ":>", "typeOperator")
})

/// The indentation the editor would put on a new line typed at the end.
function indentAtEnd(source: string) {
  const state = EditorState.create({doc: source, extensions: [ocaml()]})
  return getIndentation(state, source.length)
}

test("a body is indented under what opened it", () => {
  assert.equal(indentAtEnd("module M = struct\n"), 2)
  assert.equal(indentAtEnd("module type S = sig\n"), 2)
  assert.equal(indentAtEnd("let x = begin\n"), 2)
  assert.equal(indentAtEnd("let x = for i = 0 to n do\n"), 2)
  assert.equal(indentAtEnd("let x = f (\n"), 2)
  assert.equal(indentAtEnd("let xs = [\n  1;\n"), 2)
})

test("the word that closes a body goes back out", () => {
  const state = EditorState.create({
    doc: "module M = struct\n  let x = 1\nend",
    extensions: [ocaml()]
  })
  assert.equal(getIndentation(state, state.doc.line(3).from), 0)
})

test("a closing bracket goes back out", () => {
  const state = EditorState.create({doc: "let xs = [\n  1;\n]", extensions: [ocaml()]})
  assert.equal(getIndentation(state, state.doc.line(3).from), 0)
})

test("bodies fold", () => {
  const source = "module M = struct\n  let x = 1\nend"
  const state = EditorState.create({doc: source, extensions: [ocaml()]})
  const range = foldable(state, 0, state.doc.line(1).to)
  assert.ok(range, "a structure should fold")
  assert.equal(source.slice(range!.from, range!.to).trim(), "let x = 1")
})

test("a comment folds", () => {
  const source = "(*\n * note\n *)\nlet x = 1"
  const state = EditorState.create({doc: source, extensions: [ocaml()]})
  assert.ok(foldable(state, 0, state.doc.line(1).to), "a comment should fold")
})

test("the language knows how a comment is written", () => {
  const state = EditorState.create({doc: "let x = 1", extensions: [ocaml()]})
  const data = state.languageDataAt<{block?: {open: string; close: string}}>("commentTokens", 0)
  assert.deepEqual(data[0]?.block, {open: "(*", close: "*)"})
})

// A highlight selector naming a node the grammar does not build is dropped
// without a word, and the code it meant to colour keeps whatever it inherited.
// Reading the selectors back against the node set is the only way to see it.
test("every highlight selector names a node the parser builds", () => {
  const nodes = new Set(ocamlLanguage.parser.nodeSet.types.map(type => type.name))
  const source = readFileSync(join(here, "..", "src", "ocaml.ts"), "utf8")
  const styleTags = source.slice(source.indexOf("styleTags({"))
  const unknown = new Set<string>()

  for (const [, selector] of styleTags.matchAll(/"([^"]+)"\s*:/g)) {
    for (const path of selector.split(" ")) {
      for (const segment of path.split("/")) {
        if (segment && segment != "..." && !nodes.has(segment)) unknown.add(segment)
      }
    }
  }
  for (const [, plain] of styleTags.matchAll(/^\s{8}([A-Za-z_]\w*):/gm)) {
    if (!nodes.has(plain)) unknown.add(plain)
  }

  assert.deepEqual([...unknown], [], "styleTags names nodes the grammar never builds")
})

test("completion proposes the standard library and the names in the file", () => {
  const state = EditorState.create({doc: "", extensions: [ocaml()]})
  const sources = state.languageDataAt<unknown>("autocomplete", 0)
  assert.equal(sources.length, 2, "the language should carry two completion sources")
})

test("the function an application calls is highlighted as a call", () => {
  assertTagged("let x = f y", "f", "functionCall")
  assertTagged("let x = f y", "y", "variableName")
  assertTagged("let x = List.map f xs", "map", "functionCall")
  assertTagged("let x = List.map f xs", "f", "variableName")
})

/// The text a fold that starts on `line` would hide.
function foldedText(source: string, line: number) {
  const state = EditorState.create({doc: source, extensions: [ocaml()]})
  const l = state.doc.line(line)
  const range = foldable(state, l.from, l.to)
  return range ? source.slice(range.from, range.to) : null
}

test("a definition folds from its first line", () => {
  assert.equal(foldedText("let f x =\n  x + 1\nlet y = 2", 1), "\n  x + 1")
  assert.equal(foldedText("type t =\n  | A\n  | B", 1), "\n  | A\n  | B")
  assert.equal(foldedText("let y = 2", 1), null)
})

test("a loop folds between do and done, and begin between begin and end", () => {
  assert.equal(foldedText("let () =\n  for i = 1 to 3 do\n    f i\n  done", 2), "\n    f i\n  ")
  assert.equal(foldedText("let () =\n  begin\n    f ()\n  end", 2), "\n    f ()\n  ")
})
