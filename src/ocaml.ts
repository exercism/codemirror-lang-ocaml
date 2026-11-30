import {parser} from "./parser.js"
import {
  LRLanguage,
  LanguageSupport,
  TreeIndentContext,
  continuedIndent,
  delimitedIndent,
  foldNodeProp,
  foldInside,
  indentNodeProp
} from "@codemirror/language"
import {styleTags, tags as t} from "@lezer/highlight"
import {CompletionSource} from "@codemirror/autocomplete"
import {EditorState} from "@codemirror/state"
import {SyntaxNode} from "@lezer/common"
import {localCompletionSource, outsideLiterals, snippets} from "./complete.js"
import {completeWords} from "./complete-words.js"

const bracketed =
  "ParenExpression ParenPattern ParenType TypeArguments UnpackModule " +
  "PackModule FunctorParameter LocalType DefaultedPattern IndexBrackets"

const braced =
  "RecordExpression RecordPattern RecordDeclaration ObjectCopy"

const squared =
  "ListExpression ListPattern ArrayExpression ArrayPattern " +
  "ClassTypeArguments ClassTypeParameters PolymorphicVariantType"

const attributes = "Attribute ItemAttribute FloatingAttribute Extension FloatingExtension"

/// The bodies OCaml closes with a word rather than a bracket. `struct`, `sig`,
/// `object` and `begin` each indent what they hold and put the closer back on
/// the margin the opener stood on.
function wordDelimitedIndent(closing: string) {
  return (context: TreeIndentContext) => {
    const after = context.textAfter
    const space = after.match(/^\s*/)![0].length
    const closes = after.slice(space, space + closing.length) == closing
    return context.lineIndent(context.node.from) + (closes ? 0 : context.unit)
  }
}

/// A definition that runs over several lines folds from the end of its first
/// line, so `let f x =` stays visible and the body hides.
function foldFromHeader(node: SyntaxNode, state: EditorState) {
  const line = state.doc.lineAt(node.from)
  return node.to > line.to ? {from: line.to, to: node.to} : null
}

/// `begin ... end` folds between its two words, and a loop between its `do`
/// and its `done`.
function foldBetween(open: string, close: string) {
  return (node: SyntaxNode, state: EditorState) => {
    const first = node.getChild(open), last = node.getChild(close)
    if (!first || !last) return null
    return state.doc.lineAt(first.to).number < state.doc.lineAt(last.from).number
      ? {from: first.to, to: last.from} : null
  }
}

export const ocamlLanguage = LRLanguage.define({
  name: "ocaml",
  parser: parser.configure({
    props: [
      indentNodeProp.add({
        [bracketed]: delimitedIndent({closing: ")"}),
        [braced]: delimitedIndent({closing: "}"}),
        [squared]: delimitedIndent({closing: "]"}),
        "Structure Signature ObjectExpression BeginExpression": wordDelimitedIndent("end"),
        "WhileExpression ForExpression": wordDelimitedIndent("done"),
        // A binding's body stands one step in from the word that opened it, and
        // so does the arm of a clause. Neither has a bracket to measure against.
        "LetDefinition LetExpression TypeDefinition MatchArm ValDeclaration":
          continuedIndent(),
        "Comment DocComment": () => null
      }),
      foldNodeProp.add({
        [bracketed]: foldInside,
        [braced]: foldInside,
        [squared]: foldInside,
        [attributes]: foldInside,
        "Structure Signature ObjectExpression": node => ({
          from: node.from + (node.firstChild ? node.firstChild.to - node.from : 0),
          to: node.to - 3
        }),
        "Comment DocComment": node => ({from: node.from + 2, to: node.to - 2}),
        "LetDefinition TypeDefinition ExceptionDefinition": foldFromHeader,
        BeginExpression: foldBetween("begin", "end"),
        "WhileExpression ForExpression": foldBetween("do", "done")
      }),
      styleTags({
        "open include module": t.moduleKeyword,
        "let and rec in val external type class method initializer": t.definitionKeyword,
        "exception constraint inherit functor sig struct object": t.definitionKeyword,
        "fun function of nonrec": t.definitionKeyword,
        "LetOperator AndOperator": t.definitionKeyword,
        "if then else match with when begin end do done": t.controlKeyword,
        "for while to downto try assert new lazy": t.controlKeyword,
        "mutable private virtual as": t.modifier,
        Boolean: t.bool,
        IntegerLiteral: t.integer,
        FloatLiteral: t.float,
        CharLiteral: t.character,
        "String QuotedString": t.string,
        "StringStart StringContent StringEnd": t.string,
        Escape: t.escape,
        Comment: t.blockComment,
        DocComment: t.docComment,
        // An attribute is a note to a compiler pass rather than to the runtime,
        // which is what `meta` is for. Its payload keeps whatever colour the
        // code inside it earned.
        "Attribute/... ItemAttribute/... FloatingAttribute/...": t.meta,
        "Extension/... FloatingExtension/...": t.meta,
        "AttributeName/...": t.special(t.meta),
        ExtensionSuffix: t.special(t.meta),
        "TypeName MethodType/Definition": t.typeName,
        TypeVariable: t.typeName,
        // A capitalised word is a constructor unless a dot marks it as a module,
        // and the two are told apart by the tokenizer rather than here. What is
        // left over is the last segment of a module path, which no dot follows.
        CapitalName: t.className,
        ModuleSegment: t.namespace,
        "ModulePath/CapitalName": t.namespace,
        // The backtick is part of the tag rather than punctuation beside it, so
        // the whole of `` `Red `` arrives as one range.
        "VariantTag `": t.className,
        "TypeDefinition/Definition": t.definition(t.typeName),
        "ModuleName/CapitalName ModuleName/ModuleSegment": t.definition(t.namespace),
        "FunctionBinding/Definition": t.definition(t.function(t.variableName)),
        "Method/Definition": t.definition(t.function(t.propertyName)),
        "FieldDeclaration/Definition FieldName": t.propertyName,
        // The name in front of `with` is the record being copied rather than
        // one of its fields, and it is spelled like a field path because that
        // is what reads `{a.b with c = 1}`.
        "RecordExpression/FieldName": t.variableName,
        "LabeledParameter/Definition OptionalParameter/Definition": t.definition(t.propertyName),
        "LabeledArgument/Identifier OptionalArgument/Identifier": t.propertyName,
        Definition: t.definition(t.variableName),
        Identifier: t.variableName,
        OperatorName: t.function(t.variableName),
        "Callee/Identifier": t.function(t.variableName),
        Operator: t.operator,
        PrefixOperator: t.operator,
        "mod land lor lxor lsl lsr asr or": t.operator,
        "Star Lt Gt Amp Bang ColonEq ::": t.operator,
        "Arrow LeftArrow Eq PlusEq": t.definitionOperator,
        "Ellipsis ..": t.punctuation,
        Wildcard: t.special(t.variableName),
        Variance: t.modifier,
        ":>": t.typeOperator,
        "#": t.derefOperator,
        ".": t.derefOperator,
        "( )": t.paren,
        "[ ] [| |] [< [>": t.squareBracket,
        "{ } {< >}": t.brace,
        "[@ [@@ [@@@ [% [%%": t.squareBracket,
        ", ;": t.separator,
        ";;": t.separator,
        "|": t.separator,
        ":": t.punctuation,
        "~ ?": t.punctuation
      })
    ]
  }),
  languageData: {
    // OCaml has no line comment. A block one is what every editor's toggle has
    // to reach for, and writing a line comment here would emit something the
    // compiler rejects.
    commentTokens: {block: {open: "(*", close: "*)"}},
    closeBrackets: {brackets: ["(", "[", "{", '"']},
    indentOnInput: /^\s*(\}|\)|\]|\|\]|end|done|\| )$/
  }
})

const keywords = (
  "and as assert asr begin class constraint do done downto else end exception " +
  "external false for fun function functor if in include inherit initializer " +
  "land lazy let lor lsl lsr lxor match method mod module mutable new nonrec " +
  "object of open or private rec sig struct then to true try type val virtual " +
  "when while with"
)
  .split(" ")
  .map(label => ({label, type: "keyword"}))

// The corner of the standard library somebody reaches for without looking it
// up, which is the half worth proposing.
const types = [
  "array", "bool", "bytes", "char", "exn", "float", "format", "in_channel",
  "int", "int32", "int64", "lazy_t", "list", "nativeint", "option",
  "out_channel", "ref", "result", "string", "unit"
].map(label => ({label, type: "type"}))

const modules = [
  "Array", "Atomic", "Bool", "Buffer", "Bytes", "Char", "Complex", "Digest",
  "Either", "Filename", "Float", "Format", "Fun", "Gc", "Hashtbl", "In_channel",
  "Int", "Int32", "Int64", "Lazy", "Lexing", "List", "Map", "Marshal", "Nativeint",
  "Option", "Out_channel", "Parsing", "Printexc", "Printf", "Queue", "Random",
  "Result", "Scanf", "Seq", "Set", "Stack", "Stdlib", "String", "StringLabels",
  "Sys", "Uchar", "Unit"
].map(label => ({label, type: "namespace"}))

const functions = [
  "abs", "append", "assoc", "bool_of_string", "close_in", "close_out", "compare",
  "concat", "exists", "failwith", "filter", "filter_map", "float_of_int",
  "float_of_string", "flush", "fold_left", "fold_right", "for_all", "fst",
  "hd", "ignore", "incr", "init", "input_line", "int_of_char", "int_of_float",
  "int_of_string", "invalid_arg", "iter", "iteri", "length", "map", "mapi",
  "max", "mem", "min", "nth", "open_in", "open_out", "output_string",
  "partition", "prerr_endline", "print_char", "print_endline", "print_float",
  "print_int", "print_newline", "print_string", "raise", "read_int",
  "read_line", "really_input_string", "ref", "rev", "rev_map", "snd", "sort",
  "split", "sprintf", "string_of_bool", "string_of_float", "string_of_int",
  "succ", "tl", "of_list", "to_list", "to_string", "try_with"
].map(label => ({label, type: "function"}))

const constructors = [
  "Error", "Exit", "Failure", "false", "Invalid_argument", "Left",
  "Not_found", "None", "Ok", "Out_of_memory", "Right", "Some",
  "Stack_overflow", "Sys_error", "true"
].map(label => ({label, type: "constant"}))

/// Autocompletion for OCaml's keywords and the parts of the standard library
/// that are reached for often enough to be worth proposing.
/// It also offers the snippets, and nothing inside strings and comments.
export const ocamlCompletion: CompletionSource = outsideLiterals(completeWords([
  ...snippets,
  ...constructors,
  ...functions,
  ...keywords,
  ...modules,
  ...types
]))

/// OCaml language support, with completion for keywords, snippets, the
/// standard library and the names declared in the file.
export function ocaml() {
  return new LanguageSupport(ocamlLanguage, [
    ocamlLanguage.data.of({autocomplete: ocamlCompletion}),
    ocamlLanguage.data.of({autocomplete: localCompletionSource})
  ])
}

export {parser, localCompletionSource, snippets}
