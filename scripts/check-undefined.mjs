// Guarda anti-undefined: falha o build se código em src/ usar um nome que
// não existe no âmbito ("x is not defined" em produção, ex. re-export
// `export { toPerson } from ...` usado localmente sem import).
// ESLint no-undef com parser TypeScript — leve, sem type-check completo.
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import globals from "globals";
import fs from "node:fs";
import path from "node:path";

const linter = new Linter();
const config = {
  files: ["**/*.{ts,tsx}"],
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
    globals: {
      ...globals.browser,
      ...globals.node,
      ...globals.es2022,
      // Nomes só de tipo (lib DOM/Node/React UMD) — não existem em runtime,
      // o no-undef sem type-checker não os distingue de valores.
      React: "readonly",
      NodeJS: "readonly",
      EventListener: "readonly",
      PermissionName: "readonly",
      ChildNode: "readonly",
      Keyframe: "readonly",
      TexImageSource: "readonly",
      KHR_parallel_shader_compile: "readonly",
      MediaStreamConstraints: "readonly",
      JsonWebKey: "readonly",
      EcKeyGenParams: "readonly",
      IDBTransactionMode: "readonly",
      CryptoKeyPair: "readonly",
      RequestInit: "readonly",
    },
  },
  rules: { "no-undef": "error" },
};

function walk(d, a = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, a);
    else if (/\.(ts|tsx)$/.test(e.name)) a.push(p);
  }
  return a;
}

const issues = [];
for (const file of walk("src")) {
  const code = fs.readFileSync(file, "utf8");
  for (const m of linter.verify(code, config, { filename: file })) {
    if (m.ruleId === "no-undef")
      issues.push(`${file}:${m.line}:${m.column} ${m.message}`);
    else if (m.fatal) issues.push(`${file}:${m.line}:${m.column} FATAL ${m.message}`);
  }
}

if (issues.length) {
  console.error("check-undefined: nomes não definidos encontrados:\n" + issues.join("\n"));
  process.exit(1);
}
console.log("check-undefined: ok, nenhum nome não definido em src/");
