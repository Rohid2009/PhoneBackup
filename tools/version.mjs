// writes web/version.json: which files this version has, so installed phones can fetch only what changed
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
const [dir, n] = [process.argv[2], Number(process.argv[3])];
if (!dir || !Number.isInteger(n)) throw new Error("usage: version.mjs <web dir> <number>");
const files = {};
(function walk(d) {
  for (const f of readdirSync(join(dir, d)).sort()) {
    const p = d ? d + "/" + f : f;
    if (statSync(join(dir, p)).isDirectory()) walk(p);
    else if (p !== "version.json") files[p] = createHash("sha256").update(readFileSync(join(dir, p))).digest("hex");
  }
})("");
const v = /const APPVER='([^']+)'/.exec(readFileSync(join(dir, "index.html"), "utf8"))[1];
// "native": the oldest phone shell (Updater.NATIVE) that can run these pages
writeFileSync(join(dir, "version.json"), JSON.stringify({ n, v, native: 1, files }));
console.log("version", v, n, Object.keys(files).length, "files");
