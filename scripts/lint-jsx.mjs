// Cheap ES3 guard for the ExtendScript files: AE's engine has no let/const,
// arrow functions, template literals, classes or native JSON, and a trailing
// comma can be a hard parse error. A syntax error only shows up at run time
// inside AE, so catch the usual offenders here.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = new URL("../jsx/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const rules = [
  [/\b(let|const|class)\b\s+[A-Za-z_$]/, "ES6 declaration (let/const/class)"],
  [/=>/, "arrow function"],
  [/`/, "template literal"],
  [/\bJSON\./, "native JSON (use AEJSON)"],
  [/,\s*[}\]]/, "trailing comma"],
  [/\.(forEach|map|filter|reduce|indexOf)\(/, "ES5 array method (not available in ExtendScript ES3)"],
];

function strip(line) {
  return line
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/\/\/.*$/, "");
}

let bad = 0;
for (const f of readdirSync(dir).filter((n) => n.endsWith(".jsx"))) {
  const lines = readFileSync(join(dir, f), "utf8").split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = strip(raw);
    for (const [re, why] of rules) {
      if (re.test(line)) {
        console.error(`${f}:${i + 1}: ${why}: ${raw.trim()}`);
        bad++;
      }
    }
  });
}
if (bad) {
  console.error(`${bad} problem(s)`);
  process.exit(1);
}
console.log("jsx lint ok");
