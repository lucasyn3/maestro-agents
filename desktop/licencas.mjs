// Writes the licenses of everything that goes inside the setup program, as those licenses ask.
// node desktop/licencas.mjs <output file> <Node's license file>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [out, nodeLicense] = process.argv.slice(2);
const { packages } = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const own = packages[''];
// Of the development packages, these end up in the interface; the others only build it.
const inPage = Object.keys(own.devDependencies).filter((n) => !/^(@types\/|@vitejs\/|typescript$|vite$)/.test(n));

const seen = new Map();
function visit(name, from) {
  let at = from;
  let key;
  for (;;) {
    key = `${at ? `${at}/` : ''}node_modules/${name}`;
    if (packages[key]) break;
    if (!at) return; // optional and not for this system
    at = at.includes('/node_modules/') ? at.slice(0, at.lastIndexOf('/node_modules/')) : '';
  }
  if (seen.has(key)) return;
  seen.set(key, name);
  for (const dep of Object.keys({ ...packages[key].dependencies, ...packages[key].optionalDependencies })) visit(dep, key);
}
for (const name of [...Object.keys(own.dependencies), ...inPage]) visit(name, '');

const parts = [`O Maestro Agents usa os programas abaixo, cada um com a sua licença.\n`, `==== Node.js ====\n\n${fs.readFileSync(nodeLicense, 'utf8')}`];
for (const [key, name] of [...seen].sort((a, b) => a[1].localeCompare(b[1]))) {
  const dir = path.join(root, key);
  if (!fs.existsSync(dir)) continue;
  const file = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
  parts.push(`==== ${name} ${packages[key].version} (${packages[key].license ?? 'ver texto'}) ====\n\n${file ? fs.readFileSync(path.join(dir, file), 'utf8') : 'Sem arquivo de licença no pacote.'}`);
}
fs.writeFileSync(out, parts.join('\n\n'));
console.log(`Licencas: ${parts.length - 1} programas`);
