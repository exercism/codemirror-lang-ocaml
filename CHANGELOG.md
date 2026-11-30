## 1.0.2

Keywords and built-ins are completed after another word and a space, as in `if rai`.

## 1.0.1

The README is restructured. This release is the first published from GitHub Actions, with npm provenance.

# Changelog

## 1.0.0

This is Exercism's first release of the package, published as
`@exercism/codemirror-lang-ocaml`. It adds a `Callee` node for the function an
application calls, completion of the names in scope, snippets, and folding for
definitions that span several lines.

## 0.1.2 (2026-08-15)

Four things published OCaml writes that the grammar did not read, all found by
running `ocamlc -stop-after parsing` over the same files and keeping only the
disagreements.

An attribute may stand on either side of a record field's semicolon, which is
how every ppx-derived binding is written. `new` names a class and is a value, so
what follows it are that class's arguments. An operator may open with a hash,
which is where js_of_ocaml's `o##m` and `o##.f` come from. And an object type
may end `; ..`, or lend its methods from another object type named in place of
a field.

## 0.1.1 (2026-08-06)

The repository link, which npm renders as a link and a browser cannot follow
with `git+` in front of it.

## 0.1.0 (2026-08-05)

First release.

A Lezer grammar for OCaml, with highlighting, indentation, folding and
completion for the standard library. Comments nest and hold strings and
characters, an apostrophe is sorted into a type variable, a character or the end
of a name, the semicolon that ends a sequence is told from the one that
separates, and a capitalised word is told from a module by the dot after it.
