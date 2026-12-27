// Guarda anti-TDZ: falha o build se um hook/inicializador/JSX no corpo de uma
// função usar uma const/let declarada mais abaixo no mesmo corpo
// ("Cannot access 'x' before initialization" em produção, ex. deps de useEffect).
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const roots = ["src"];
const issues = [];
function walk(d, a = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, a);
    else if (/\.(ts|tsx)$/.test(e.name)) a.push(p);
  }
  return a;
}
function boundNames(name, out) {
  if (ts.isIdentifier(name)) out.push(name.text);
  else name.elements.forEach((e) => { if (ts.isBindingElement(e)) boundNames(e.name, out); });
  return out;
}
for (const file of roots.flatMap((r) => walk(r))) {
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  function visitFn(fn) {
    if (!fn.body || !ts.isBlock(fn.body)) return;
    const params = new Set();
    fn.parameters.forEach((p) => boundNames(p.name, []).forEach((n) => params.add(n)));
    const decls = new Map(); // nome -> nó declaração (só nível superior do corpo)
    for (const st of fn.body.statements) {
      if (ts.isVariableStatement(st))
        for (const d of st.declarationList.declarations)
          boundNames(d.name, []).forEach((n) => { if (!decls.has(n)) decls.set(n, d); });
    }
    if (!decls.size) return;
    function check(node, shadowed) {
      // Callbacks executam depois: não descer (deps ficam fora do callback).
      if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) return;
      let inner = shadowed;
      if (ts.isBlock(node) || ts.isCaseBlock(node)) {
        inner = new Set(shadowed);
        const stmts = ts.isBlock(node) ? node.statements : node.clauses.flatMap((c) => c.statements);
        for (const st of stmts)
          if (ts.isVariableStatement(st))
            for (const d of st.declarationList.declarations)
              boundNames(d.name, []).forEach((n) => inner.add(n));
      }
      if ((ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
          node.initializer && ts.isVariableDeclarationList(node.initializer)) {
        inner = new Set(inner);
        node.initializer.declarations.forEach((d) => boundNames(d.name, []).forEach((n) => inner.add(n)));
      }
      if (ts.isCatchClause(node) && node.variableDeclaration)
        boundNames(node.variableDeclaration.name, []).forEach((n) => (inner = new Set(inner)).add(n));
      if (ts.isIdentifier(node) && decls.has(node.text) && !params.has(node.text) && !inner.has(node.text)) {
        const d = decls.get(node.text);
        const p = node.parent;
        const isNameOnly =
          (ts.isPropertyAccessExpression(p) && p.name === node) ||
          (ts.isPropertyAssignment(p) && p.name === node) ||
          (ts.isJsxAttribute(p) && p.name === node) ||
          ts.isVariableDeclaration(p) || ts.isBindingElement(p) ||
          (ts.isPropertySignature(p) && p.name === node);
        if (!isNameOnly && node.getStart() < d.getStart())
          issues.push(`${file}:${line(node)} '${node.text}' usado antes da declaração (linha ${line(d)}) — TDZ em produção`);
      }
      ts.forEachChild(node, (c) => check(c, inner));
    }
    for (const st of fn.body.statements) check(st, new Set());
  }
  (function visit(n) {
    if (ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) visitFn(n);
    ts.forEachChild(n, visit);
  })(sf);
}
if (issues.length) {
  console.error("✖ check-tdz: uso antes da declaração detetado:\n" + [...new Set(issues)].join("\n"));
  process.exit(1);
}
console.log("✔ check-tdz: nenhum uso antes da declaração em src/");
