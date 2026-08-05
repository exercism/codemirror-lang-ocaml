// Groups the corpus's first error per file by the token it stands on, so the
// shape that costs the most files names itself.
//
//   node test/errors.ts path/to/ocaml/files [howMany]

import {parser} from "../dist/index.js"
import {readdirSync, readFileSync, statSync} from "fs"
import {join} from "path"

const root = process.argv[2]
const show = Number(process.argv[3] ?? 30)

function ocamlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(entry => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return ocamlFiles(path)
    return entry.endsWith(".ml") || entry.endsWith(".mli") ? [path] : []
  })
}

const kinds = new Map<string, {count: number; example: string}>()

for (const file of ocamlFiles(root)) {
  const source = readFileSync(file, "utf8")
  const tree = parser.parse(source)
  let at = -1
  tree.iterate({
    enter(node) {
      if (at < 0 && node.type.isError) at = node.from
    }
  })
  if (at < 0) continue

  const lineStart = source.lastIndexOf("\n", at) + 1
  let lineEnd = source.indexOf("\n", at)
  if (lineEnd < 0) lineEnd = source.length
  const line = source.slice(lineStart, lineEnd).trim()
  const rest = source.slice(at, lineEnd)
  const key = (rest.match(/^\S+/)?.[0] ?? "<end of line>").slice(0, 12)

  const kind = kinds.get(key) ?? {count: 0, example: `${file}:${source.slice(0, at).split("\n").length}  ${line.slice(0, 90)}`}
  kind.count++
  kinds.set(key, kind)
}

for (const [key, kind] of [...kinds].sort((a, b) => b[1].count - a[1].count).slice(0, show)) {
  console.log(`${String(kind.count).padStart(5)}  ${key.padEnd(14)} ${kind.example}`)
}
