import {parser} from "./dist/index.js"
for (const c of process.argv.slice(2)) {
  const tree = parser.parse(c)
  const errs = []
  tree.iterate({enter(n){ if (n.type.isError) errs.push(`${n.from}:${JSON.stringify(c.slice(n.from, n.from+24))}`)}})
  console.log(errs.length ? `FAIL ${JSON.stringify(c)}\n     ${errs.join(" ")}` : `ok   ${JSON.stringify(c)}`)
}
