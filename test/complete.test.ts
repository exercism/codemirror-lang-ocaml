// These tests put the cursor at the `‸` in each snippet of code and ask every
// completion source the language provides what it would offer there.

import {test} from "node:test"
import assert from "node:assert"
import {ocaml, snippets} from "../dist/index.js"
import {EditorState} from "@codemirror/state"
import {ensureSyntaxTree} from "@codemirror/language"
import {CompletionContext} from "@codemirror/autocomplete"
import type {CompletionResult, CompletionSource} from "@codemirror/autocomplete"

async function labelsAt(code: string, explicit = false) {
  const pos = code.indexOf("‸")
  const doc = code.slice(0, pos) + code.slice(pos + 1)
  // A new state parses for a few milliseconds and then stops, which on a busy
  // machine leaves the tree unfinished. This finishes the parse, and the empty
  // transaction hands the finished tree to the state.
  const created = EditorState.create({doc, extensions: [ocaml()]})
  ensureSyntaxTree(created, doc.length, 5000)
  const state = created.update({}).state
  const context = new CompletionContext(state, pos, explicit)
  const sources = state.languageDataAt<CompletionSource>("autocomplete", pos)
  const labels: string[] = []
  for (const source of sources) {
    const result = (await source(context)) as CompletionResult | null
    if (result) for (const option of result.options) labels.push(option.label)
  }
  return labels
}

async function offers(code: string, ...names: string[]) {
  const labels = await labelsAt(code)
  for (const name of names)
    assert.ok(labels.includes(name), `expected ${name} at the cursor in ${JSON.stringify(code)}`)
}

async function withholds(code: string, ...names: string[]) {
  const labels = await labelsAt(code)
  for (const name of names)
    assert.ok(!labels.includes(name), `did not expect ${name} at the cursor in ${JSON.stringify(code)}`)
}

test("keywords, the standard library and snippets are offered", async () => {
  await offers("let x = Li‸", "List")
  await offers("let x = pr‸", "print_endline", "print_string")
  await offers("let x = ma‸", "match", "map")
  await offers("let x = f‸", "fun", "function", "for", "fold_left")
})

test("there are snippets for the common constructs", () => {
  const labels = snippets.map(s => s.label)
  for (const label of ["let", "let rec", "match", "function", "fun", "if", "try",
                       "for", "while", "type", "module", "module type", "exception"])
    assert.ok(labels.includes(label), `expected a ${label} snippet`)
})

test("top-level definitions are offered everywhere", async () => {
  await offers("let double x = x * 2\n\nlet y = dou‸", "double")
  await offers("let y = dou‸\n\nlet double x = x * 2", "double")
  await offers("let pi = 3.14\nlet area r = p‸", "pi")
})

test("parameters are offered inside their function and nowhere else", async () => {
  await offers("let area width height = wi‸", "width", "height")
  await withholds("let area width height = width\nlet y = wi‸", "width", "height")
  await offers("let f ~size ?(scale = 1) = s‸", "size", "scale")
})

test("each binding of a let ... and sees only its own parameters", async () => {
  await offers("let rec even n = n = 0 || odd (n - 1)\nand odd m = (o‸)", "m", "even", "odd")
  await withholds("let rec even n = n = 0 || odd (n - 1)\nand odd m = (o‸)", "n")
})

test("the names of a let ... in are offered in its body", async () => {
  await offers("let f x =\n  let total = x + 1 in\n  tot‸", "total", "x")
  await offers("let f () =\n  let (a, b) = (1, 2) in\n  z‸", "a", "b")
  await withholds("let f () =\n  (let inner = 1 in inner) + 1\nlet g = in‸", "inner")
})

test("the variables bound by a match arm are offered in that arm", async () => {
  const code = "let f = function\n  | Some value -> val‸\n  | None -> 0"
  await offers(code, "value")
  await withholds("let f = function\n  | Some value -> 1\n  | None -> va‸", "value")
  await offers("let f = function\n  | x :: rest when re‸", "rest", "x")
  await offers("let f r = match r with\n  | {name; age = a} -> n‸", "name", "a")
})

test("fun and for bind their names", async () => {
  await offers("let f = List.map (fun item -> it‸)", "item")
  await offers("let f n = for index = 1 to n do ind‸ done", "index")
})

test("types, constructors, fields, exceptions and modules are offered", async () => {
  const code = "type shape =\n  | Circle of float\n  | Rect of {width : float}\n" +
    "type point = {x : int; y : int}\nexception Too_big of int\nmodule Geometry = struct end\n" +
    "let f s = s‸"
  await offers(code, "shape", "Circle", "Rect", "point", "x", "y", "Too_big", "Geometry")
})

test("a module's definitions are offered inside it", async () => {
  await offers("module M = struct\n  let helper = 1\n  let f () = hel‸\nend", "helper")
  await offers("module M = struct\n  let helper = 1\nend\nlet g = G‸", "M")
})

test("an interface's declarations are offered", async () => {
  await offers("val square : int -> int\nval zero : int\ntype t\nlet x = s‸", "square", "zero", "t")
})

test("nothing is offered inside strings and comments", async () => {
  await withholds('let total = 1\nlet s = "to‸"', "total", "List")
  await withholds("let total = 1\n(* to‸ *)", "total", "List")
})

test("no local names after a dot", async () => {
  await withholds("let my_length = 1\nlet x = List.my‸", "my_length")
})
