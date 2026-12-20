import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MiseDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';

const ALLOWED_EXTERNAL_LINK_SANITIZERS = new Set([
  'safeExternalUrl',
  'sanitizeHref',
  'buildYouTubeTimestampUrl',
]);

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isNullishOrEmptyLiteral(rawExpr: ts.Expression): boolean {
  const expr = unwrapExpression(rawExpr);
  if (expr.kind === ts.SyntaxKind.NullKeyword || expr.kind === ts.SyntaxKind.FalseKeyword) {
    return true;
  }
  if (ts.isIdentifier(expr) && expr.text === 'undefined') {
    return true;
  }
  return (
    (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) && expr.text === ''
  );
}

function collectImportedSanitizers(sourceFile: ts.SourceFile): Set<string> {
  const imported = new Set<string>();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt)) continue;
    const namedBindings = stmt.importClause?.namedBindings;
    if (!namedBindings || !ts.isNamedImports(namedBindings)) continue;
    for (const element of namedBindings.elements) {
      const originalName = element.propertyName ? element.propertyName.text : element.name.text;
      if (ALLOWED_EXTERNAL_LINK_SANITIZERS.has(originalName)) {
        imported.add(element.name.text);
      }
    }
  }
  return imported;
}

function isBindingNameMatch(binding: ts.BindingName, target: string): boolean {
  if (ts.isIdentifier(binding)) {
    return binding.text === target;
  }
  return binding.elements.some(
    (element) => !ts.isOmittedExpression(element) && isBindingNameMatch(element.name, target)
  );
}

function getScopeStatements(node: ts.Node): readonly ts.Statement[] | null {
  if (
    ts.isBlock(node) ||
    ts.isSourceFile(node) ||
    ts.isModuleBlock(node) ||
    ts.isCaseClause(node) ||
    ts.isDefaultClause(node)
  ) {
    return node.statements;
  }
  return null;
}

function findConstInitializer(
  name: string,
  scopeNode: ts.Node
): { initializer: ts.Expression; decl: ts.VariableDeclaration } | null {
  let child: ts.Node = scopeNode;
  let current: ts.Node | undefined = scopeNode.parent;
  while (current) {
    if (ts.isFunctionLike(current)) {
      if (current.parameters.some((param) => isBindingNameMatch(param.name, name))) {
        return null;
      }
    }
    const statements = getScopeStatements(current);
    if (statements) {
      for (let i = statements.length - 1; i >= 0; i -= 1) {
        const stmt = statements[i]!;
        if (stmt.pos >= child.pos) continue;
        if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) {
          return null;
        }
        if (!ts.isVariableStatement(stmt)) continue;
        const isConst = (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0;
        for (const decl of stmt.declarationList.declarations) {
          if (!isBindingNameMatch(decl.name, name)) continue;
          if (isConst && ts.isIdentifier(decl.name) && decl.initializer) {
            return { initializer: decl.initializer, decl };
          }
          return null;
        }
      }
    }
    child = current;
    current = current.parent;
  }
  return null;
}

function isShadowedByLocalDeclaration(name: string, scopeNode: ts.Node): boolean {
  let current: ts.Node | undefined = scopeNode;
  while (current) {
    if (ts.isFunctionLike(current)) {
      if (current.parameters.some((param) => isBindingNameMatch(param.name, name))) {
        return true;
      }
    }
    const statements = getScopeStatements(current);
    if (statements) {
      for (const stmt of statements) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) {
          return true;
        }
        if (
          ts.isVariableStatement(stmt) &&
          stmt.declarationList.declarations.some((decl) => isBindingNameMatch(decl.name, name))
        ) {
          return true;
        }
      }
    }
    current = current.parent;
  }
  return false;
}

function isSanitizedUrlExpression(
  rawExpr: ts.Expression,
  scopeNode: ts.Node,
  importedSanitizers: Set<string>,
  seenVars: Set<string>
): boolean {
  const expr = unwrapExpression(rawExpr);
  if (ts.isCallExpression(expr)) {
    return (
      ts.isIdentifier(expr.expression) &&
      importedSanitizers.has(expr.expression.text) &&
      !isShadowedByLocalDeclaration(expr.expression.text, scopeNode)
    );
  }
  if (ts.isConditionalExpression(expr)) {
    const trueNullish = isNullishOrEmptyLiteral(expr.whenTrue);
    const falseNullish = isNullishOrEmptyLiteral(expr.whenFalse);
    if (trueNullish && falseNullish) return false;
    const trueOk =
      trueNullish ||
      isSanitizedUrlExpression(expr.whenTrue, scopeNode, importedSanitizers, new Set(seenVars));
    const falseOk =
      falseNullish ||
      isSanitizedUrlExpression(expr.whenFalse, scopeNode, importedSanitizers, new Set(seenVars));
    return trueOk && falseOk;
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return isSanitizedUrlExpression(
        expr.right,
        scopeNode,
        importedSanitizers,
        new Set(seenVars)
      );
    }
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      const leftOk = isSanitizedUrlExpression(
        expr.left,
        scopeNode,
        importedSanitizers,
        new Set(seenVars)
      );
      const rightOk =
        isNullishOrEmptyLiteral(expr.right) ||
        isSanitizedUrlExpression(expr.right, scopeNode, importedSanitizers, new Set(seenVars));
      return leftOk && rightOk;
    }
    return false;
  }
  if (ts.isIdentifier(expr)) {
    if (seenVars.has(expr.text)) return false;
    const found = findConstInitializer(expr.text, scopeNode);
    if (!found) return false;
    const nextSeen = new Set(seenVars);
    nextSeen.add(expr.text);
    return isSanitizedUrlExpression(found.initializer, found.decl, importedSanitizers, nextSeen);
  }
  return false;
}

function getStaticJsxStringValue(attr: ts.JsxAttribute): string | null {
  const init = attr.initializer;
  if (!init) return null;
  if (ts.isStringLiteral(init)) return init.text;
  if (ts.isJsxExpression(init) && init.expression) {
    const expr = unwrapExpression(init.expression);
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text;
    }
  }
  return null;
}

function containsBlankTargetString(node: ts.Node): boolean {
  if (
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
    node.text.trim().toLowerCase() === '_blank'
  ) {
    return true;
  }
  return Boolean(ts.forEachChild(node, containsBlankTargetString));
}

function hasBlankTarget(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr?.initializer) return false;
  return containsBlankTargetString(attr.initializer);
}

function hasNoopenerNoreferrer(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  const value = getStaticJsxStringValue(attr);
  if (!value) return false;
  const tokens = new Set(value.toLowerCase().split(/\s+/).filter(Boolean));
  return tokens.has('noopener') && tokens.has('noreferrer');
}

function findExternalLinkViolations(
  content: string,
  relPath: string
): { anchorCount: number; violations: string[] } {
  const sourceFile = ts.createSourceFile(
    relPath,
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const importedSanitizers = collectImportedSanitizers(sourceFile);
  const violations: string[] = [];
  let anchorCount = 0;

  const visit = (node: ts.Node): void => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'a'
    ) {
      anchorCount += 1;
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      let hrefAttr: ts.JsxAttribute | undefined;
      let targetAttr: ts.JsxAttribute | undefined;
      let relAttr: ts.JsxAttribute | undefined;

      for (const prop of node.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue;
        if (prop.name.text === 'href') hrefAttr = prop;
        if (prop.name.text === 'target') targetAttr = prop;
        if (prop.name.text === 'rel') relAttr = prop;
      }

      if (hrefAttr?.initializer && ts.isJsxExpression(hrefAttr.initializer)) {
        const expr = hrefAttr.initializer.expression;
        if (!expr || !isSanitizedUrlExpression(expr, hrefAttr, importedSanitizers, new Set())) {
          violations.push(
            `${relPath}:${line}: dynamic <a href={...}> must pass through safeExternalUrl, sanitizeHref, or buildYouTubeTimestampUrl`
          );
        }
      }

      if (hasBlankTarget(targetAttr) && !hasNoopenerNoreferrer(relAttr)) {
        violations.push(
          `${relPath}:${line}: <a target="_blank"> must include rel="noopener noreferrer"`
        );
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return { anchorCount, violations };
}

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Client image safety invariants', () => {
  it('sanitizes every <img> tag with safeExternalUrl and sets referrerPolicy="no-referrer"', () => {
    const clientRoot = path.resolve(import.meta.dirname, '../src/client');
    const files = collectTsxFiles(clientRoot);
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const imgTags = content.match(/<img\b[\s\S]*?\/>/g);
      if (!imgTags) continue;

      const rel = path.relative(path.resolve(import.meta.dirname, '..'), file);
      if (!content.includes('safeExternalUrl')) {
        violations.push(
          `${rel}: renders <img> without importing/using safeExternalUrl (validate image URLs before rendering)`
        );
      }

      for (const tag of imgTags) {
        if (!/referrerPolicy\s*=\s*["']no-referrer["']/.test(tag)) {
          violations.push(
            `${rel}: <img> is missing referrerPolicy="no-referrer" (required on all external/recipe images)`
          );
        }
        if (/src\s*=\s*\{\s*[a-zA-Z0-9_?]+\.imageUrl\s*\}/.test(tag)) {
          violations.push(
            `${rel}: <img> passes raw *.imageUrl directly to src={...}; wrap with safeExternalUrl(...) first`
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('Client external-link safety invariants', () => {
  it('sanitizes every dynamic <a href={...}> and enforces rel="noopener noreferrer" when target="_blank"', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const clientRoot = path.join(repoRoot, 'src/client');
    const files = collectTsxFiles(clientRoot);
    const violations: string[] = [];
    let totalAnchors = 0;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(repoRoot, file);
      const result = findExternalLinkViolations(content, rel);
      totalAnchors += result.anchorCount;
      violations.push(...result.violations);
    }

    expect(totalAnchors).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  it('catches unsanitized dynamic hrefs, reassignable bindings, and missing rel tokens', () => {
    const unsafeFixture = [
      "import { safeExternalUrl } from '../recipeDisplay.js';",
      'export function Demo(props: { url: string }) {',
      '  const raw = props.url;',
      '  let mutable = safeExternalUrl(props.url);',
      '  mutable = props.url;',
      '  const safe = safeExternalUrl(props.url);',
      '  return (',
      '    <div>',
      '      <a href={props.url} target="_blank" rel="noopener noreferrer">raw prop</a>',
      '      <a href={raw} target="_blank" rel="noopener noreferrer">raw const</a>',
      '      <a href={mutable ?? undefined} target="_blank" rel="noopener noreferrer">mutable</a>',
      '      <a href={safe!} target="_blank">missing rel</a>',
      '      <a href={safe!} target="_blank" rel="noopener">partial rel</a>',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    const unsafeResult = findExternalLinkViolations(unsafeFixture, 'fixture/Unsafe.tsx');
    expect(unsafeResult.anchorCount).toBe(5);
    expect(unsafeResult.violations).toHaveLength(5);

    const safeFixture = [
      "import { safeExternalUrl } from '../recipeDisplay.js';",
      "import { sanitizeHref } from '../links.js';",
      "import { buildYouTubeTimestampUrl } from '../../shared/youtube.js';",
      'export function SafeDemo(props: { url: string; sec: number | null }) {',
      '  const a = safeExternalUrl(props.url);',
      '  const b = props.sec !== null ? buildYouTubeTimestampUrl(props.url, props.sec) : null;',
      '  return (',
      '    <div>',
      '      {a && <a href={a} target="_blank" rel="noopener noreferrer">source</a>}',
      '      {b && <a href={b} target="_blank" rel="noreferrer noopener">video</a>}',
      '      <a href={sanitizeHref(props.url)!} target="_blank" rel="noopener noreferrer">helper</a>',
      '      <a href="/recipes">static internal</a>',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    const safeResult = findExternalLinkViolations(safeFixture, 'fixture/Safe.tsx');
    expect(safeResult.anchorCount).toBe(4);
    expect(safeResult.violations).toEqual([]);
  });
});

describe('Plan mutation shopping-list freshness invariants', () => {
  let tmpDir: string;
  let db: MiseDb;
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let baseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mise-invariants-'));
    db = new MiseDb(path.join(tmpDir, 'mise.db'));
    const app = createApp(db);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('PUT /api/plans/:weekStart and POST /api/plans/:weekStart/swap return updated shoppingList and prune stale checked keys', async () => {
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    const boot = (await bootRes.json()) as {
      currentWeek: string;
      recipes: Array<{ id: string }>;
      metricsByRecipeId: Record<string, { totalCostEur: number }>;
    };

    const cheapest = [...boot.recipes].sort(
      (a, b) =>
        (boot.metricsByRecipeId[a.id]?.totalCostEur ?? 999) -
        (boot.metricsByRecipeId[b.id]?.totalCostEur ?? 999)
    );
    expect(cheapest.length).toBeGreaterThanOrEqual(15);

    const weekA = cheapest.slice(0, 7).map((r, dayIndex) => ({
      dayIndex,
      recipeId: r.id,
      servings: 4,
      locked: false,
    }));

    const putARes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: weekA }),
    });
    expect(putARes.status).toBe(200);
    const putA = (await putARes.json()) as {
      shoppingList: { items: Array<{ key: string }>; checkedCount: number };
    };
    expect(putA.shoppingList.items.length).toBeGreaterThan(0);

    for (const item of putA.shoppingList.items) {
      await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemKey: item.key, checked: true }),
      });
    }
    await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemKey: 'stale-nonexistent-item', checked: true }),
    });

    const weekB = cheapest.slice(7, 14).map((r, dayIndex) => ({
      dayIndex,
      recipeId: r.id,
      servings: 4,
      locked: false,
    }));
    const putBRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: weekB }),
    });
    expect(putBRes.status).toBe(200);
    const putB = (await putBRes.json()) as {
      shoppingList: { items: Array<{ key: string; checked: boolean }>; checkedCount: number };
    };
    const bKeys = new Set(putB.shoppingList.items.map((i) => i.key));
    expect(bKeys.has('stale-nonexistent-item')).toBe(false);
    expect(putB.shoppingList.checkedCount).toBe(
      putB.shoppingList.items.filter((i) => i.checked).length
    );

    const swapRes = await fetch(`${baseUrl}/api/plans/${boot.currentWeek}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dayIndex: 0, recipeId: cheapest[14]!.id }),
    });
    expect(swapRes.status).toBe(200);
    const swapData = (await swapRes.json()) as {
      shoppingList: { items: Array<{ key: string }> };
    };
    const getShopRes = await fetch(`${baseUrl}/api/shopping-list/${boot.currentWeek}`);
    const getShop = (await getShopRes.json()) as { items: Array<{ key: string }> };
    expect(swapData.shoppingList.items.map((i) => i.key)).toEqual(getShop.items.map((i) => i.key));
  });
});

function collectSourceFiles(targets: string[]): string[] {
  const results: string[] = [];
  for (const target of targets) {
    if (!fs.existsSync(target)) continue;
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      if (/\.(ts|tsx)$/.test(target)) {
        results.push(target);
      }
      continue;
    }
    for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
      const full = path.join(target, entry.name);
      if (entry.isDirectory()) {
        results.push(...collectSourceFiles([full]));
      } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
        results.push(full);
      }
    }
  }
  return results;
}

describe('Lint and type suppression ban invariants', () => {
  it('forbids ESLint and TypeScript suppression directives across src/, tests/, scripts/, e2e/, and playwright.config.ts', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const playwrightConfig = path.join(repoRoot, 'playwright.config.ts');
    expect(fs.existsSync(playwrightConfig)).toBe(true);
    const files = collectSourceFiles([
      path.join(repoRoot, 'src'),
      path.join(repoRoot, 'tests'),
      path.join(repoRoot, 'scripts'),
      path.join(repoRoot, 'e2e'),
      playwrightConfig,
    ]);
    expect(files.some((f) => path.relative(repoRoot, f).startsWith(`e2e${path.sep}`))).toBe(true);
    expect(files).toContain(playwrightConfig);
    const bannedPatterns = [
      new RegExp(['eslint', 'disable'].join('-')),
      new RegExp(['@ts', 'ignore'].join('-')),
      new RegExp(['@ts', 'expect', 'error'].join('-')),
      new RegExp(['@ts', 'nocheck'].join('-')),
    ];
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(repoRoot, file);
      for (const pattern of bannedPatterns) {
        if (pattern.test(content)) {
          violations.push(`${rel}: contains banned suppression matching ${pattern.source}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
