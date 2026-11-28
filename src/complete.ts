import {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
  ifNotIn,
  snippetCompletion as snip
} from "@codemirror/autocomplete"
import {syntaxTree} from "@codemirror/language"
import {Text} from "@codemirror/state"
import {NodeWeakMap, SyntaxNode} from "@lezer/common"

/// Snippets for the constructs people write most often in OCaml.
export const snippets: readonly Completion[] = [
  snip("let ${name} ${args} =\n\t${}", {
    label: "let",
    detail: "function",
    type: "keyword"
  }),
  snip("let rec ${name} ${args} =\n\t${}", {
    label: "let rec",
    detail: "recursive function",
    type: "keyword"
  }),
  snip("let ${name} = ${value} in\n${}", {
    label: "let",
    detail: "in",
    type: "keyword"
  }),
  snip("match ${expression} with\n| ${pattern} -> ${}\n| _ -> ${}", {
    label: "match",
    detail: "with",
    type: "keyword"
  }),
  snip("function\n| ${pattern} -> ${}\n| _ -> ${}", {
    label: "function",
    detail: "match on the argument",
    type: "keyword"
  }),
  snip("fun ${x} -> ${}", {
    label: "fun",
    detail: "anonymous function",
    type: "keyword"
  }),
  snip("if ${condition} then ${} else ${}", {
    label: "if",
    detail: "then else",
    type: "keyword"
  }),
  snip("try ${expression} with\n| ${exception} -> ${}", {
    label: "try",
    detail: "with",
    type: "keyword"
  }),
  snip("for ${i} = ${0} to ${n} do\n\t${}\ndone", {
    label: "for",
    detail: "loop",
    type: "keyword"
  }),
  snip("while ${condition} do\n\t${}\ndone", {
    label: "while",
    detail: "loop",
    type: "keyword"
  }),
  snip("type ${name} =\n\t| ${Constructor}\n\t| ${Constructor} of ${type}", {
    label: "type",
    detail: "variant",
    type: "keyword"
  }),
  snip("type ${name} = { ${field} : ${type} }", {
    label: "type",
    detail: "record",
    type: "keyword"
  }),
  snip("module ${Name} = struct\n\t${}\nend", {
    label: "module",
    detail: "struct",
    type: "keyword"
  }),
  snip("module type ${Name} = sig\n\t${}\nend", {
    label: "module type",
    detail: "sig",
    type: "keyword"
  }),
  snip("exception ${Name} of ${type}", {
    label: "exception",
    detail: "definition",
    type: "keyword"
  }),
  snip("List.fold_left (fun ${acc} ${x} -> ${}) ${initial} ${list}", {
    label: "fold_left",
    detail: "fold with a function",
    type: "function"
  })
]

// Every node here opens a scope: the names it binds are visible inside it and
// nowhere else. A top-level `let` sees the names defined around it, and its
// parameters are visible only inside it.
const ScopeNodes = new Set([
  "File",
  "Structure",
  "Signature",
  "ObjectExpression",
  "LetDefinition",
  "LetExpression",
  "LetModuleExpression",
  "LetExceptionExpression",
  "FunExpression",
  "MatchArm",
  "ForExpression",
  "Method",
  "ClassDefinition"
])

type Def = (node: SyntaxNode, type: string) => void

// The nodes inside a pattern that bind nothing themselves: a type annotation,
// a guard, and the default value of an optional parameter.
const notPattern = new Set([
  "TypeConstraint", "CoercionConstraint", "Guard", "Arrow", "Eq", "ReturnType",
  "PolyType", "FunctionType", "TupleType", "TypeName", "ParenType"
])

// The variables a pattern binds are its `Definition` nodes. A record pattern
// `{name; age = a}` binds `name` because no pattern follows it.
function patternVariables(node: SyntaxNode, def: Def) {
  if (node.name == "Definition") {
    def(node, "variable")
  } else if (node.name == "FieldPattern") {
    if (!node.getChild("Eq")) {
      const names = node.getChildren("FieldName")
      if (names.length) def(names[names.length - 1], "variable")
    } else {
      let ch = node.getChild("Eq")!.nextSibling
      for (; ch; ch = ch.nextSibling) patternVariables(ch, def)
    }
  } else if (node.name == "DefaultedPattern") {
    for (let ch = node.firstChild; ch && ch.name != "Eq"; ch = ch.nextSibling)
      patternVariables(ch, def)
  } else if (!notPattern.has(node.name)) {
    for (let ch = node.firstChild; ch; ch = ch.nextSibling) patternVariables(ch, def)
  }
}

function parameters(node: SyntaxNode, def: Def) {
  for (const param of node.getChildren("Parameter")) patternVariables(param, def)
}

// A `let` binds one or more names, each between `let` or `and` and the `=`.
// `let f x = ...` binds a function, and `let (a, b) = ...` binds what the
// pattern names.
function letNames(node: SyntaxNode, def: Def) {
  let lhs = false
  for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
    const name = ch.name
    if (name == "let" || name == "and" || name == "LetOperator" || name == "AndOperator") {
      lhs = true
    } else if (name == "Eq" || name == "in") {
      lhs = false
    } else if (lhs) {
      if (name == "FunctionBinding") {
        const fn = ch.getChild("Definition")
        if (fn) def(fn, "function")
      } else {
        patternVariables(ch, def)
      }
    }
  }
}

// A `let ... and ...` holds several bindings, and the parameters of each one are
// visible only in its own body. The binding that holds the cursor is the last
// one that starts before it.
function letParameters(node: SyntaxNode, pos: number, def: Def) {
  let current: SyntaxNode | null = null
  for (let ch = node.firstChild; ch && ch.from < pos; ch = ch.nextSibling)
    if (ch.name == "FunctionBinding") current = ch
    else if (ch.name == "in" && ch.to <= pos) current = null
  if (current) parameters(current, def)
}

function typeNames(node: SyntaxNode, def: Def) {
  for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
    switch (ch.name) {
      case "Definition":
        if (node.name == "TypeDefinition") def(ch, "type")
        break
      case "ConstructorDeclaration": {
        const name = ch.getChild("CapitalName")
        if (name) def(name, "constant")
        typeNames(ch, def)
        break
      }
      case "FieldDeclaration": {
        const name = ch.getChild("Definition")
        if (name) def(name, "property")
        break
      }
      case "VariantDeclaration":
      case "RecordDeclaration":
        typeNames(ch, def)
        break
    }
  }
}

// What a node declares into the scope around it, when the walk over that scope
// meets it. Returning true stops the walk going into the node.
const gatherers: {[name: string]: (node: SyntaxNode, def: Def) => boolean} = {
  LetDefinition(node, def) {
    letNames(node, def)
    return true
  },
  TypeDefinition(node, def) {
    typeNames(node, def)
    return true
  },
  ExceptionDefinition(node, def) {
    const name = node.getChild("ConstructorDeclaration")?.getChild("CapitalName")
    if (name) def(name, "constant")
    return true
  },
  ModuleDefinition(node, def) {
    for (const name of node.getChildren("ModuleName")) {
      const id = name.firstChild
      if (id) def(id, "namespace")
    }
    return true
  },
  ModuleTypeDefinition(node, def) {
    const id = node.getChild("ModuleName")?.firstChild
    if (id) def(id, "namespace")
    return true
  },
  ValDeclaration(node, def) {
    const name = node.getChild("Definition")
    const isFunction = !!node.getChild("FunctionType")
    if (name) def(name, isFunction ? "function" : "variable")
    return true
  },
  External(node, def) {
    const name = node.getChild("Definition")
    if (name) def(name, "function")
    return true
  },
  ClassDefinition(node, def) {
    for (const name of node.getChildren("Definition")) def(name, "class")
    return true
  },
  InstanceVariable(node, def) {
    const name = node.getChild("Definition")
    if (name) def(name, "variable")
    return true
  },
  Method() {
    return true
  }
}

// The names a scope node binds for itself: a function's parameters, the names
// of a `let ... in`, the variables a match arm or a `for` loop binds. Some of
// them depend on where the cursor is, so they are not cached.
function ownBindings(node: SyntaxNode, pos: number, def: Def) {
  switch (node.name) {
    case "LetDefinition":
      letParameters(node, pos, def)
      break
    case "LetExpression":
      letNames(node, def)
      letParameters(node, pos, def)
      break
    case "LetModuleExpression": {
      const id = node.getChild("ModuleName")?.firstChild
      if (id) def(id, "namespace")
      break
    }
    case "LetExceptionExpression": {
      const name = node.getChild("ConstructorDeclaration")?.getChild("CapitalName")
      if (name) def(name, "constant")
      break
    }
    case "FunExpression":
    case "Method":
    case "ClassDefinition":
      parameters(node, def)
      break
    case "MatchArm":
      for (let ch = node.firstChild; ch && ch.name != "Guard" && ch.name != "Arrow"; ch = ch.nextSibling)
        patternVariables(ch, def)
      break
    case "ForExpression":
      for (let ch = node.firstChild; ch && ch.name != "Eq"; ch = ch.nextSibling)
        patternVariables(ch, def)
      break
    case "ObjectExpression": {
      const self = node.getChild("SelfPattern")
      if (self) patternVariables(self, def)
      break
    }
  }
}

const cache = new NodeWeakMap<readonly Completion[]>()

// The names declared by the items and fields directly inside a scope.
function declaredIn(doc: Text, node: SyntaxNode): readonly Completion[] {
  const cached = cache.get(node)
  if (cached) return cached
  const completions: Completion[] = []
  const walk = (parent: SyntaxNode) => {
    for (let ch = parent.firstChild; ch; ch = ch.nextSibling) {
      const gather = gatherers[ch.name]
      if (gather && gather(ch, (n, type) => completions.push({label: doc.sliceString(n.from, n.to), type})))
        continue
      if (!ScopeNodes.has(ch.name)) walk(ch)
    }
  }
  if (node.name == "File" || node.name == "Structure" || node.name == "Signature" ||
      node.name == "ObjectExpression") walk(node)
  cache.set(node, completions)
  return completions
}

const Identifier = /^[\w'\xa1-￿]*$/

const dontComplete = [
  "String",
  "StringStart",
  "StringContent",
  "StringEnd",
  "Escape",
  "QuotedString",
  "CharLiteral",
  "Comment",
  "DocComment",
  "LineDirective"
]

/// Completes the names declared in the file that are in scope at the cursor:
/// top-level values, functions, types, constructors, record fields, modules and
/// exceptions, and also parameters, the names a `let ... in` binds, and the
/// variables bound by match arms, `fun` and `for` loops.
export const localCompletionSource: CompletionSource = (
  context: CompletionContext
): CompletionResult | null => {
  const inner = syntaxTree(context.state).resolveInner(context.pos, -1)
  if (dontComplete.includes(inner.name)) return null
  const word = context.matchBefore(/[\w'\xa1-￿]+/)
  if (!word && !context.explicit) return null
  // `List.l` asks for a name out of another module, and `r.f` for a field of a
  // record value. Neither is a name this scope declares.
  const start = word ? word.from : context.pos
  if (context.state.sliceDoc(start - 1, start) == ".") return null
  const doc = context.state.doc
  const options: Completion[] = []
  const seen = new Set<string>()
  const def: Def = (n, type) => {
    const label = doc.sliceString(n.from, n.to)
    if (!label || label == word?.text || seen.has(label)) return
    seen.add(label)
    options.push({label, type})
  }
  for (let node: SyntaxNode | null = inner; node; node = node.parent) {
    if (!ScopeNodes.has(node.name)) continue
    ownBindings(node, context.pos, def)
    for (const option of declaredIn(doc, node)) {
      if (option.label != word?.text && !seen.has(option.label)) {
        seen.add(option.label)
        options.push(option)
      }
    }
  }
  return {options, from: start, validFor: Identifier}
}

/// Wraps a completion source so it says nothing in strings and comments.
export function outsideLiterals(source: CompletionSource): CompletionSource {
  return ifNotIn(dontComplete, source)
}
