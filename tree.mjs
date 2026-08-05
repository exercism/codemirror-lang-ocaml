import {parser} from "./dist/index.js"
const src = process.argv[2]
const c = parser.parse(src).cursor()
do { let d=0,n=c.node; while(n.parent){d++;n=n.parent}
  console.log("  ".repeat(d) + c.name + " " + JSON.stringify(src.slice(c.from, Math.min(c.to, c.from+30))))
} while (c.next())
