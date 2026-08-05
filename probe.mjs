import {parser} from "./dist/index.js"
for (const src of process.argv.slice(2)) {
  let bad = -1
  parser.parse(src).iterate({enter(n) { if (bad < 0 && n.type.isError) bad = n.from }})
  console.log(bad < 0 ? `ok   ${JSON.stringify(src)}` : `FAIL ${JSON.stringify(src)}\n     ${bad}:${JSON.stringify(src.slice(bad, bad + 24))}`)
}
