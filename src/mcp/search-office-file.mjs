import { officeRows } from "./local-documents.mjs";

// This short-lived parser only receives the individual file admitted by the caller.
const [file, pattern, ignoreCase, limit, literal] = process.argv.slice(2);
const insensitive = ignoreCase === "true";
const normalize = text => insensitive ? text.toLowerCase() : text;
const regex = literal === "true" ? null : new RegExp(pattern, insensitive ? "iu" : "u");
let remaining = Number(limit), line = 0;
for await (const match of officeRows(file)) {
  line++;
  if (regex ? regex.test(match) : normalize(match).includes(normalize(pattern))) {
    process.stdout.write(JSON.stringify({ file, line, match: match.slice(0, 100) }) + "\n");
    if (--remaining <= 0) break;
  }
}
