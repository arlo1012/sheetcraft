import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

type Violation = {
  file: string;
  line: number;
  rule: string;
  excerpt: string;
};

type BrowserGlobalReference = {
  index: number;
  name: string;
};

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceExtensions = new Set([".ts", ".tsx", ".vue", ".css", ".scss"]);
const ignoredDirectories = new Set(["dist", "node_modules", ".git", "coverage"]);
const runtimePackages = [
  {
    name: "@sheetcraft/core",
    sourceDirectory: "packages/core/src",
    manifest: "packages/core/package.json",
  },
  {
    name: "@sheetcraft/sheet-engine",
    sourceDirectory: "packages/sheet-engine/src",
    manifest: "packages/sheet-engine/package.json",
  },
  {
    name: "@sheetcraft/xlsx-io",
    sourceDirectory: "packages/xlsx-io/src",
    manifest: "packages/xlsx-io/package.json",
  },
] as const;
const forbiddenRuntimeImports = [
  /^vue(?:\/|$)/u,
  /^@vue\//u,
  /^tdesign-vue-next(?:\/|$)/u,
  /^@floating-ui\//u,
  /^vue-i18n(?:\/|$)/u,
];
const nodeBuiltinModules = new Set([
  "assert",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "domain",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "stream",
  "string_decoder",
  "sys",
  "timers",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "wasi",
  "worker_threads",
  "zlib",
]);
const browserGlobalNamePattern =
  /^(?:window|document|navigator|localStorage|sessionStorage|location|history|ClipboardEvent|DataTransfer|HTMLElement|HTML[A-Za-z]+Element|Element|Node|CanvasRenderingContext2D|OffscreenCanvas|ResizeObserver|MutationObserver|requestAnimationFrame|cancelAnimationFrame|matchMedia)$/u;
const importPattern =
  /(?:\bfrom\s*|\bimport\s*\(|\bimport\s*)(["'])([^"']+)\1|\bexport(?:\s+type)?(?:\s*\*)?(?:\s*\{[^}]*\})?\s+from\s*(["'])([^"']+)\3/gu;

type LexicalScope = {
  parent: LexicalScope | undefined;
  isFunctionScope: boolean;
  values: Set<string>;
  types: Set<string>;
};

function toPosixPath(path: string): string {
  return path.split(sep).join("/");
}

function collectSourceFiles(directory: string): string[] {
  if (!existsSync(directory)) {
    return [];
  }

  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = resolve(directory, entry);
    const details = statSync(path);
    if (details.isDirectory()) {
      if (!ignoredDirectories.has(entry)) {
        files.push(...collectSourceFiles(path));
      }
      continue;
    }

    const extension = entry.slice(entry.lastIndexOf("."));
    if (sourceExtensions.has(extension)) {
      files.push(path);
    }
  }
  return files;
}

function findLineNumber(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

function createLexicalScope(
  parent: LexicalScope | undefined,
  isFunctionScope: boolean,
): LexicalScope {
  return {
    parent,
    isFunctionScope,
    values: new Set<string>(),
    types: new Set<string>(),
  };
}

function enclosingFunctionScope(scope: LexicalScope): LexicalScope {
  let current: LexicalScope | undefined = scope;
  while (current && !current.isFunctionScope) {
    current = current.parent;
  }
  return current ?? scope;
}

function hasLexicalValue(scope: LexicalScope, name: string): boolean {
  let current: LexicalScope | undefined = scope;
  while (current) {
    if (current.values.has(name)) return true;
    current = current.parent;
  }
  return false;
}

function hasLexicalType(scope: LexicalScope, name: string): boolean {
  let current: LexicalScope | undefined = scope;
  while (current) {
    if (current.types.has(name)) return true;
    current = current.parent;
  }
  return false;
}

function addBindingName(name: ts.BindingName, target: Set<string>): void {
  if (ts.isIdentifier(name)) {
    target.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) {
      addBindingName(element.name, target);
    }
  }
}

function isFunctionLikeNode(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

function hoistVarStatements(node: ts.Node, target: Set<string>): void {
  ts.forEachChild(node, (child) => {
    if (isFunctionLikeNode(child) || ts.isClassDeclaration(child) || ts.isClassExpression(child)) {
      return;
    }
    if (
      ts.isVariableStatement(child) &&
      (child.declarationList.flags & ts.NodeFlags.BlockScoped) === 0
    ) {
      for (const declaration of child.declarationList.declarations) {
        addBindingName(declaration.name, target);
      }
    } else if (
      (ts.isForStatement(child) || ts.isForInStatement(child) || ts.isForOfStatement(child)) &&
      child.initializer &&
      ts.isVariableDeclarationList(child.initializer) &&
      (child.initializer.flags & ts.NodeFlags.BlockScoped) === 0
    ) {
      for (const declaration of child.initializer.declarations) {
        addBindingName(declaration.name, target);
      }
    }
    hoistVarStatements(child, target);
  });
}

function collectStatementDeclarations(
  statements: ts.NodeArray<ts.Statement>,
  scope: LexicalScope,
): void {
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      const target =
        (statement.declarationList.flags & ts.NodeFlags.BlockScoped) === 0
          ? enclosingFunctionScope(scope).values
          : scope.values;
      for (const declaration of statement.declarationList.declarations) {
        addBindingName(declaration.name, target);
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name) {
      scope.values.add(statement.name.text);
    } else if (ts.isClassDeclaration(statement) && statement.name) {
      scope.values.add(statement.name.text);
      scope.types.add(statement.name.text);
    } else if (ts.isEnumDeclaration(statement)) {
      scope.values.add(statement.name.text);
      scope.types.add(statement.name.text);
    } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      scope.types.add(statement.name.text);
    } else if (ts.isModuleDeclaration(statement) && ts.isIdentifier(statement.name)) {
      scope.values.add(statement.name.text);
      scope.types.add(statement.name.text);
    } else if (ts.isImportDeclaration(statement) && statement.importClause) {
      const clause = statement.importClause;
      const clauseTypeOnly = clause.isTypeOnly;
      if (clause.name) {
        scope.types.add(clause.name.text);
        if (!clauseTypeOnly) scope.values.add(clause.name.text);
      }
      if (clause.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          scope.types.add(clause.namedBindings.name.text);
          if (!clauseTypeOnly) scope.values.add(clause.namedBindings.name.text);
        } else {
          for (const element of clause.namedBindings.elements) {
            scope.types.add(element.name.text);
            if (!clauseTypeOnly && !element.isTypeOnly) {
              scope.values.add(element.name.text);
            }
          }
        }
      }
    } else if (ts.isImportEqualsDeclaration(statement)) {
      scope.types.add(statement.name.text);
      if (!statement.isTypeOnly) scope.values.add(statement.name.text);
    }
  }
}

function collectInferTypes(node: ts.Node, target: Set<string>): void {
  if (ts.isInferTypeNode(node)) {
    target.add(node.typeParameter.name.text);
  }
  ts.forEachChild(node, (child) => collectInferTypes(child, target));
}

function isNonReferenceIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isQualifiedName(parent) && parent.right === node) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) {
    return true;
  }
  if (
    (ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isEnumMember(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isModuleDeclaration(parent) ||
      ts.isTypeParameterDeclaration(parent) ||
      ts.isImportClause(parent) ||
      ts.isNamespaceImport(parent) ||
      ts.isImportEqualsDeclaration(parent)) &&
    parent.name === node
  ) {
    return true;
  }
  if (ts.isImportSpecifier(parent)) return true;
  if (ts.isExportSpecifier(parent)) {
    const namedExports = parent.parent;
    const exportDecl = namedExports.parent;
    if (ts.isExportDeclaration(exportDecl) && exportDecl.moduleSpecifier) return true;
    return parent.propertyName !== undefined && parent.name === node;
  }
  if (
    (ts.isLabeledStatement(parent) ||
      ts.isBreakStatement(parent) ||
      ts.isContinueStatement(parent)) &&
    parent.label === node
  ) {
    return true;
  }
  if (ts.isJsxAttribute(parent) && parent.name === node) return true;
  return false;
}

function isTypeReferencePosition(node: ts.Identifier): boolean {
  let current: ts.Node = node;
  while (current.parent) {
    const parent = current.parent;
    if (ts.isTypeQueryNode(parent)) {
      return false;
    }
    if (ts.isComputedPropertyName(parent) && parent.expression === current) {
      return false;
    }
    if (ts.isExpressionWithTypeArguments(parent)) {
      const heritage = parent.parent;
      if (
        heritage &&
        ts.isHeritageClause(heritage) &&
        heritage.token === ts.SyntaxKind.ExtendsKeyword &&
        (ts.isClassDeclaration(heritage.parent) || ts.isClassExpression(heritage.parent)) &&
        parent.expression === current
      ) {
        return false;
      }
      return true;
    }
    if (
      ts.isTypeNode(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent)
    ) {
      return true;
    }
    current = parent;
  }
  return false;
}

function getBrowserGlobalReferences(
  source: string,
  filePath = "source.ts",
): BrowserGlobalReference[] {
  const scriptKind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const rootScope = createLexicalScope(undefined, true);
  collectStatementDeclarations(sourceFile.statements, rootScope);
  hoistVarStatements(sourceFile, rootScope.values);

  const references: BrowserGlobalReference[] = [];

  const visit = (node: ts.Node, scope: LexicalScope): void => {
    if (ts.isIdentifier(node)) {
      if (
        browserGlobalNamePattern.test(node.text) &&
        !isNonReferenceIdentifier(node) &&
        !(isTypeReferencePosition(node)
          ? hasLexicalType(scope, node.text)
          : hasLexicalValue(scope, node.text))
      ) {
        references.push({ index: node.getStart(sourceFile), name: node.text });
      }
      return;
    }

    if (ts.isBlock(node) || ts.isModuleBlock(node)) {
      const blockScope = createLexicalScope(scope, ts.isModuleBlock(node));
      collectStatementDeclarations(node.statements, blockScope);
      if (ts.isModuleBlock(node)) hoistVarStatements(node, blockScope.values);
      ts.forEachChild(node, (child) => visit(child, blockScope));
      return;
    }

    if (ts.isCaseBlock(node)) {
      const caseScope = createLexicalScope(scope, false);
      for (const clause of node.clauses) {
        collectStatementDeclarations(clause.statements, caseScope);
      }
      ts.forEachChild(node, (child) => visit(child, caseScope));
      return;
    }

    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      const forScope = createLexicalScope(scope, false);
      if (node.initializer && ts.isVariableDeclarationList(node.initializer)) {
        const target =
          (node.initializer.flags & ts.NodeFlags.BlockScoped) === 0
            ? enclosingFunctionScope(forScope).values
            : forScope.values;
        for (const declaration of node.initializer.declarations) {
          addBindingName(declaration.name, target);
        }
      }
      ts.forEachChild(node, (child) => visit(child, forScope));
      return;
    }

    if (ts.isCatchClause(node)) {
      const catchScope = createLexicalScope(scope, false);
      if (node.variableDeclaration) {
        addBindingName(node.variableDeclaration.name, catchScope.values);
      }
      ts.forEachChild(node, (child) => visit(child, catchScope));
      return;
    }

    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    ) {
      const fnScope = createLexicalScope(scope, true);
      if (ts.isFunctionExpression(node) && node.name) {
        fnScope.values.add(node.name.text);
      }
      for (const typeParam of node.typeParameters ?? []) {
        fnScope.types.add(typeParam.name.text);
      }
      for (const parameter of node.parameters) {
        addBindingName(parameter.name, fnScope.values);
      }
      if (node.body) {
        if (ts.isBlock(node.body)) {
          collectStatementDeclarations(node.body.statements, fnScope);
        }
        hoistVarStatements(node.body, fnScope.values);
      }
      ts.forEachChild(node, (child) => visit(child, fnScope));
      return;
    }

    if (
      ts.isFunctionTypeNode(node) ||
      ts.isConstructorTypeNode(node) ||
      ts.isCallSignatureDeclaration(node) ||
      ts.isConstructSignatureDeclaration(node) ||
      ts.isMethodSignature(node)
    ) {
      const sigScope = createLexicalScope(scope, false);
      for (const typeParam of node.typeParameters ?? []) {
        sigScope.types.add(typeParam.name.text);
      }
      for (const parameter of node.parameters) {
        addBindingName(parameter.name, sigScope.values);
      }
      ts.forEachChild(node, (child) => visit(child, sigScope));
      return;
    }

    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const classScope = createLexicalScope(scope, false);
      if (ts.isClassExpression(node) && node.name) {
        classScope.values.add(node.name.text);
        classScope.types.add(node.name.text);
      }
      for (const typeParam of node.typeParameters ?? []) {
        classScope.types.add(typeParam.name.text);
      }
      ts.forEachChild(node, (child) => visit(child, classScope));
      return;
    }

    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      const typeScope = createLexicalScope(scope, false);
      for (const typeParam of node.typeParameters ?? []) {
        typeScope.types.add(typeParam.name.text);
      }
      ts.forEachChild(node, (child) => visit(child, typeScope));
      return;
    }

    if (ts.isMappedTypeNode(node)) {
      const mappedScope = createLexicalScope(scope, false);
      mappedScope.types.add(node.typeParameter.name.text);
      ts.forEachChild(node, (child) => visit(child, mappedScope));
      return;
    }

    if (ts.isConditionalTypeNode(node)) {
      visit(node.checkType, scope);
      visit(node.extendsType, scope);
      const trueScope = createLexicalScope(scope, false);
      collectInferTypes(node.extendsType, trueScope.types);
      visit(node.trueType, trueScope);
      visit(node.falseType, scope);
      return;
    }

    ts.forEachChild(node, (child) => visit(child, scope));
  };

  for (const statement of sourceFile.statements) {
    visit(statement, rootScope);
  }
  return references;
}

function assertBrowserGlobalDetection(): void {
  const operationCode = 'const operation = "history.restore";';
  const browserHistory = 'window.history.pushState({}, "", "/");';
  const bareHistory = 'history.pushState({}, "", "/");';
  const templateBrowserHistory = "const label = `${window.history.length}`;";
  const localConstHistory = "const history = { pushState() {} }; history.pushState();";
  const paramLocation = "function read(location: string) { return { location }; }";
  const destructuredDocument =
    "function parse({ document }: { document: string }) { return document; }";
  const localTypeNode = "type Node = { id: string }; const queue: Node[] = [];";
  const importedNode = 'import type { Node } from "./node"; const n: Node | undefined = undefined;';
  const unshadowedSibling =
    "function shadowed(history: string) { return history; }\nfunction unshadowed() { return history.length; }";
  if (getBrowserGlobalReferences(operationCode).length !== 0) {
    throw new Error("Boundary detector must ignore browser-global names inside string literals.");
  }
  if (
    getBrowserGlobalReferences(browserHistory).some((reference) => reference.name === "window") ===
    false
  ) {
    throw new Error("Boundary detector must reject window.history browser access.");
  }
  if (
    getBrowserGlobalReferences(bareHistory).some((reference) => reference.name === "history") ===
    false
  ) {
    throw new Error("Boundary detector must reject bare history browser access.");
  }
  if (
    getBrowserGlobalReferences(templateBrowserHistory).some(
      (reference) => reference.name === "window",
    ) === false
  ) {
    throw new Error("Boundary detector must reject browser access inside template interpolation.");
  }
  for (const [label, snippet] of [
    ["local const", localConstHistory],
    ["parameter", paramLocation],
    ["destructuring", destructuredDocument],
    ["type alias", localTypeNode],
    ["import type", importedNode],
  ] as const) {
    if (getBrowserGlobalReferences(snippet).length !== 0) {
      throw new Error(`Boundary detector must ignore locally declared identifier (${label}).`);
    }
  }
  const siblingRefs = getBrowserGlobalReferences(unshadowedSibling);
  if (siblingRefs.length !== 1 || siblingRefs[0]?.name !== "history") {
    throw new Error("Boundary detector must still reject unshadowed sibling global access.");
  }
}

function getDependencyDirectionViolation(
  packageName: string,
  specifier: string,
): string | undefined {
  if (/^(?:exceljs|xlsx|sheetjs|@formulajs\/formulajs)(?:\/|$)/u.test(specifier)) {
    return `${packageName} must use first-party workbook/formula engines, not ${specifier}`;
  }
  if (packageName === "@sheetcraft/core") {
    if (/^@sheetcraft\/(?:sheet-engine|xlsx-io|web)(?:\/|$)/u.test(specifier)) {
      return `@sheetcraft/core must not depend on ${specifier}`;
    }
    return undefined;
  }
  if (packageName === "@sheetcraft/sheet-engine") {
    if (specifier.startsWith(".") || specifier.startsWith("/")) {
      return undefined;
    }
    if (specifier === "@sheetcraft/core" || specifier.startsWith("@sheetcraft/core/")) {
      return undefined;
    }
    return `@sheetcraft/sheet-engine may only depend on @sheetcraft/core, not ${specifier}`;
  }
  if (packageName === "@sheetcraft/xlsx-io") {
    if (/^@sheetcraft\/(?:sheet-engine|web)(?:\/|$)/u.test(specifier)) {
      return `@sheetcraft/xlsx-io must not depend on ${specifier}`;
    }
  }
  return undefined;
}

function assertDependencyDirection(): void {
  for (const specifier of [
    "exceljs",
    "exceljs/dist/exceljs.min.js",
    "xlsx",
    "@formulajs/formulajs",
  ]) {
    if (!getDependencyDirectionViolation("@sheetcraft/xlsx-io", specifier))
      throw new Error(`Boundary detector must reject external spreadsheet engine ${specifier}.`);
  }
  const rejectedCoreDependency = getDependencyDirectionViolation(
    "@sheetcraft/core",
    "@sheetcraft/sheet-engine/selection",
  );
  const rejectedSheetEngineDependency = getDependencyDirectionViolation(
    "@sheetcraft/sheet-engine",
    "@sheetcraft/web",
  );
  const allowedSheetEngineDependency = getDependencyDirectionViolation(
    "@sheetcraft/sheet-engine",
    "@sheetcraft/core/workbook",
  );
  if (!rejectedCoreDependency || !rejectedSheetEngineDependency || allowedSheetEngineDependency) {
    throw new Error("Boundary detector dependency-direction regression.");
  }
}

function addViolation(
  violations: Violation[],
  path: string,
  source: string,
  index: number,
  rule: string,
): void {
  const line = findLineNumber(source, index);
  const excerpt = source.split("\n")[line - 1]?.trim() ?? "";
  violations.push({
    file: toPosixPath(relative(workspaceRoot, path)),
    line,
    rule,
    excerpt,
  });
}

function checkRuntimeNeutralPackage(
  path: string,
  packageName: string,
  violations: Violation[],
): void {
  const source = readFileSync(path, "utf8");

  for (const match of source.matchAll(importPattern)) {
    const specifier = match[2] ?? match[4];
    if (!specifier) {
      continue;
    }
    const moduleName = specifier.replace(/^node:/u, "").split("/")[0] ?? specifier;
    if (forbiddenRuntimeImports.some((pattern) => pattern.test(specifier))) {
      addViolation(
        violations,
        path,
        source,
        match.index ?? 0,
        `runtime-neutral packages cannot import ${specifier}`,
      );
    }
    if (specifier.startsWith("node:") || nodeBuiltinModules.has(moduleName)) {
      addViolation(
        violations,
        path,
        source,
        match.index ?? 0,
        `runtime-neutral packages cannot import the Node builtin ${specifier}`,
      );
    }
    const dependencyDirectionViolation = getDependencyDirectionViolation(packageName, specifier);
    if (dependencyDirectionViolation) {
      addViolation(violations, path, source, match.index ?? 0, dependencyDirectionViolation);
    }
  }

  for (const match of getBrowserGlobalReferences(source, path)) {
    addViolation(
      violations,
      path,
      source,
      match.index,
      `runtime-neutral packages cannot reference browser global ${match.name}`,
    );
  }
}

function checkRuntimePackageManifest(
  manifestPath: string,
  packageName: string,
  violations: Violation[],
): void {
  if (!existsSync(manifestPath)) {
    return;
  }
  const source = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(source) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const dependencies = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ];
  for (const dependency of dependencies) {
    const dependencyDirectionViolation = getDependencyDirectionViolation(packageName, dependency);
    if (dependencyDirectionViolation) {
      addViolation(
        violations,
        manifestPath,
        source,
        source.indexOf(`"${dependency}"`),
        dependencyDirectionViolation,
      );
    }
  }
}

function isTdesignAdapter(path: string): boolean {
  const relativePath = toPosixPath(relative(workspaceRoot, path));
  return (
    (relativePath.startsWith("apps/web/src/shared/styles/_tdesign") &&
      relativePath.endsWith(".scss")) ||
    relativePath.includes("/adapters/tdesign/") ||
    relativePath.includes("/shared/tdesign/")
  );
}

function resolveWebImport(fromPath: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  const basePath = resolve(dirname(fromPath), specifier);
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.vue`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
    resolve(basePath, "index.vue"),
  ];
  if (specifier.endsWith(".js") || specifier.endsWith(".jsx")) {
    const stem = basePath.slice(0, basePath.lastIndexOf("."));
    candidates.push(`${stem}.ts`, `${stem}.tsx`);
  }
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return basePath;
}

type ModuleImportEdge = {
  file: string;
  source: string;
  index: number;
  targetRelative: string;
};

type WebModuleDiagnostics = {
  upwardViolations: Violation[];
  cycleViolations: Violation[];
  bidirectionalPairs: Array<[string, string]>;
  stronglyConnectedComponents: string[][];
};

function findStronglyConnectedComponents(adjacency: Map<string, Set<string>>): string[][] {
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];

  const strongConnect = (node: string): void => {
    indices.set(node, nextIndex);
    lowlink.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);

    for (const neighbor of adjacency.get(node) ?? []) {
      if (!indices.has(neighbor)) {
        strongConnect(neighbor);
        lowlink.set(node, Math.min(lowlink.get(node) ?? 0, lowlink.get(neighbor) ?? 0));
      } else if (onStack.has(neighbor)) {
        lowlink.set(node, Math.min(lowlink.get(node) ?? 0, indices.get(neighbor) ?? 0));
      }
    }

    if (lowlink.get(node) === indices.get(node)) {
      const component: string[] = [];
      while (stack.length > 0) {
        const member = stack.pop() as string;
        onStack.delete(member);
        component.push(member);
        if (member === node) break;
      }
      if (component.length > 1) {
        components.push(component.sort());
      }
    }
  };

  for (const node of [...adjacency.keys()].sort()) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }
  return components;
}

function checkWebModuleBoundaries(webFiles: readonly string[]): WebModuleDiagnostics {
  const webSourceRoot = resolve(workspaceRoot, "apps/web/src");
  const upwardViolations: Violation[] = [];
  const cycleViolations: Violation[] = [];
  const adjacency = new Map<string, Set<string>>();
  const edgeSites = new Map<string, ModuleImportEdge[]>();

  for (const file of webFiles) {
    const webRelative = toPosixPath(relative(webSourceRoot, file));
    if (webRelative.includes("/tests/") || webRelative.startsWith("tests/")) {
      continue;
    }
    if (!file.endsWith(".ts") && !file.endsWith(".tsx") && !file.endsWith(".vue")) {
      continue;
    }
    const source = readFileSync(file, "utf8");
    const isShared = webRelative.startsWith("shared/");
    const sourceModule = webRelative.startsWith("modules/") ? webRelative.split("/")[1] : undefined;

    for (const match of source.matchAll(importPattern)) {
      const specifier = match[2] ?? match[4];
      if (!specifier || !specifier.startsWith(".")) {
        continue;
      }
      const resolved = resolveWebImport(file, specifier);
      if (!resolved) {
        continue;
      }
      const targetRelative = toPosixPath(relative(webSourceRoot, resolved));
      if (isShared && targetRelative.startsWith("modules/")) {
        addViolation(
          upwardViolations,
          file,
          source,
          match.index ?? 0,
          `shared/ must not import upward from ${targetRelative}`,
        );
      }
      if (sourceModule && targetRelative.startsWith("modules/")) {
        const targetModule = targetRelative.split("/")[1];
        if (targetModule && targetModule !== sourceModule) {
          let neighbors = adjacency.get(sourceModule);
          if (!neighbors) {
            neighbors = new Set<string>();
            adjacency.set(sourceModule, neighbors);
          }
          neighbors.add(targetModule);
          const edgeKey = `${sourceModule}->${targetModule}`;
          let sites = edgeSites.get(edgeKey);
          if (!sites) {
            sites = [];
            edgeSites.set(edgeKey, sites);
          }
          sites.push({
            file,
            source,
            index: match.index ?? 0,
            targetRelative,
          });
        }
      }
    }
  }

  const stronglyConnectedComponents = findStronglyConnectedComponents(adjacency);
  const bidirectionalPairs: Array<[string, string]> = [];
  const sccMembership = new Map<string, string[]>();
  for (const component of stronglyConnectedComponents) {
    for (const member of component) {
      sccMembership.set(member, component);
    }
  }

  for (const [sourceModule, neighbors] of [...adjacency.entries()].sort()) {
    for (const targetModule of [...neighbors].sort()) {
      const isBidirectional = adjacency.get(targetModule)?.has(sourceModule) ?? false;
      if (isBidirectional && sourceModule < targetModule) {
        bidirectionalPairs.push([sourceModule, targetModule]);
      }
      const sourceComponent = sccMembership.get(sourceModule);
      if (sourceComponent && sourceComponent.includes(targetModule)) {
        const sites = edgeSites.get(`${sourceModule}->${targetModule}`) ?? [];
        const firstSite = sites[0];
        if (firstSite) {
          const rule = isBidirectional
            ? `Bidirectional cross-module cycle: ${sourceModule} <-> ${targetModule} (imports ${firstSite.targetRelative})`
            : `Cross-module cycle (${sourceComponent.join(" <-> ")}): ${sourceModule} -> ${targetModule} (imports ${firstSite.targetRelative})`;
          addViolation(cycleViolations, firstSite.file, firstSite.source, firstSite.index, rule);
        }
      }
    }
  }

  return {
    upwardViolations,
    cycleViolations,
    bidirectionalPairs,
    stronglyConnectedComponents,
  };
}

function checkWebSource(path: string, violations: Violation[]): void {
  if (toPosixPath(relative(workspaceRoot, path)).includes("/src/tests/")) {
    return;
  }
  const source = readFileSync(path, "utf8");

  for (const match of source.matchAll(importPattern)) {
    const specifier = match[2] ?? match[4];
    if (!specifier) {
      continue;
    }
    if (/^@sheetcraft\/(?:core|sheet-engine|xlsx-io)\/src(?:\/|$)/u.test(specifier)) {
      addViolation(
        violations,
        path,
        source,
        match.index ?? 0,
        `Web code must use a public package export instead of ${specifier}`,
      );
      continue;
    }

    if (specifier.startsWith(".")) {
      const importedPath = resolve(dirname(path), specifier);
      const packagesSourceRoot = resolve(workspaceRoot, "packages") + sep;
      if (importedPath.startsWith(packagesSourceRoot) && importedPath.includes(`${sep}src${sep}`)) {
        addViolation(
          violations,
          path,
          source,
          match.index ?? 0,
          `Web code must not deep-import package source ${specifier}`,
        );
      }
    }
  }

  if (isTdesignAdapter(path)) {
    return;
  }

  const tdesignInternalPattern =
    /--td-[A-Za-z0-9_-]+|:deep\(\s*\.t-[A-Za-z0-9_-]+|\.t-[A-Za-z0-9_-]+/gu;
  for (const match of source.matchAll(tdesignInternalPattern)) {
    addViolation(
      violations,
      path,
      source,
      match.index ?? 0,
      "Only the shared TDesign adapter may target --td-* or internal .t-* selectors",
    );
  }
}

function deduplicateViolations(violations: readonly Violation[]): Violation[] {
  return violations.filter(
    (violation, index) =>
      violations.findIndex(
        (candidate) =>
          candidate.file === violation.file &&
          candidate.line === violation.line &&
          candidate.rule === violation.rule,
      ) === index,
  );
}

function printWebModuleDiagnostics(diagnostics: WebModuleDiagnostics): void {
  if (diagnostics.upwardViolations.length === 0 && diagnostics.cycleViolations.length === 0) {
    return;
  }
  console.warn(
    `Web module boundary diagnostics (pass --strict-web-modules to fail): ${diagnostics.upwardViolations.length} shared->modules upward import(s), ${diagnostics.bidirectionalPairs.length} bidirectional module pair(s), ${diagnostics.stronglyConnectedComponents.length} cycle SCC(s).`,
  );
  for (const [left, right] of diagnostics.bidirectionalPairs) {
    console.warn(`  [cycle] ${left} <-> ${right}`);
  }
  for (const component of diagnostics.stronglyConnectedComponents) {
    if (component.length > 2) {
      console.warn(`  [scc] ${component.join(" <-> ")}`);
    }
  }
  const filesWithUpward = [
    ...new Set(diagnostics.upwardViolations.map((violation) => violation.file)),
  ];
  for (const file of filesWithUpward) {
    const count = diagnostics.upwardViolations.filter((v) => v.file === file).length;
    console.warn(`  [upward] ${file} (${count} import(s) from modules/)`);
  }
}

function main(): void {
  assertBrowserGlobalDetection();
  assertDependencyDirection();
  const strictWebModules = process.argv.includes("--strict-web-modules");
  const violations: Violation[] = [];
  const checkedPackageDirectories: string[] = [];

  for (const runtimePackage of runtimePackages) {
    const directory = resolve(workspaceRoot, runtimePackage.sourceDirectory);
    const files = collectSourceFiles(directory);
    if (files.length > 0) {
      checkedPackageDirectories.push(runtimePackage.sourceDirectory);
      for (const file of files) {
        if (toPosixPath(relative(workspaceRoot, file)).includes("/src/tests/")) {
          continue;
        }
        checkRuntimeNeutralPackage(file, runtimePackage.name, violations);
      }
    }
    checkRuntimePackageManifest(
      resolve(workspaceRoot, runtimePackage.manifest),
      runtimePackage.name,
      violations,
    );
  }

  const webSourceDirectory = resolve(workspaceRoot, "apps/web/src");
  const webFiles = collectSourceFiles(webSourceDirectory);
  for (const file of webFiles) {
    checkWebSource(file, violations);
  }

  const webDiagnostics = checkWebModuleBoundaries(webFiles);
  if (strictWebModules) {
    violations.push(...webDiagnostics.upwardViolations, ...webDiagnostics.cycleViolations);
  } else {
    printWebModuleDiagnostics(webDiagnostics);
  }

  const uniqueViolations = deduplicateViolations(violations);

  if (uniqueViolations.length > 0) {
    console.error("Architecture boundary check failed:");
    for (const violation of uniqueViolations) {
      console.error(`- ${violation.file}:${violation.line} ${violation.rule}`);
      if (violation.excerpt) {
        console.error(`  ${violation.excerpt}`);
      }
    }
    process.exitCode = 1;
    return;
  }

  const packageSummary =
    checkedPackageDirectories.length > 0 ? checkedPackageDirectories.join(", ") : "none yet";
  console.log(`Architecture boundaries passed (runtime-neutral packages: ${packageSummary}).`);
}

main();
