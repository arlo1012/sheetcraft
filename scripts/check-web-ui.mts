import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compileString } from "sass";

export type WebUiViolation = {
  file: string;
  line: number;
  rule: string;
  excerpt: string;
};

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceExtensions = new Set([".ts", ".tsx", ".vue", ".css", ".scss"]);
const ignoredDirectories = new Set(["dist", "node_modules", ".git", "coverage"]);
const rawMenuExceptions = new Set(["apps/web/src/shared/borders/BorderLineStylePanel.vue"]);
const sharedSurfaceFiles = new Set([
  "apps/web/src/shared/floating/FloatingPanelSurface.vue",
  "apps/web/src/shared/menu/MenuSurface.vue",
]);
const protectedSurfaceProperty = /^(?:(?:padding|border|background)(?:-|$)|box-shadow$)/u;
const tokenDefinitionFiles = [
  "apps/web/src/shared/styles/_foundation.scss",
  "apps/web/src/shared/styles/_semantic.scss",
  "apps/web/src/shared/styles/_tokens.scss",
] as const;

type TextRange = {
  start: number;
  text: string;
};

type ParsedTag = {
  index: number;
  tagName: string;
  attrs: string;
};

function toPosixPath(path: string): string {
  return path.split(sep).join("/");
}

function collectSourceFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];

  const files: string[] = [];
  for (const entry of readdirSync(directory).sort()) {
    const path = resolve(directory, entry);
    const details = statSync(path);
    if (details.isDirectory()) {
      if (!ignoredDirectories.has(entry)) files.push(...collectSourceFiles(path));
      continue;
    }

    if (sourceExtensions.has(entry.slice(entry.lastIndexOf(".")))) files.push(path);
  }
  return files;
}

function lineNumber(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

function excerptAt(source: string, index: number): string {
  const lineStart = source.lastIndexOf("\n", index) + 1;
  const lineEnd = source.indexOf("\n", index);
  return source.slice(lineStart, lineEnd === -1 ? source.length : lineEnd).trim();
}

function addViolation(
  violations: WebUiViolation[],
  root: string,
  file: string,
  source: string,
  index: number,
  rule: string,
): void {
  violations.push({
    file: toPosixPath(relative(root, file)),
    line: lineNumber(source, index),
    rule,
    excerpt: excerptAt(source, index),
  });
}

function stripCssCommentsPreservingOffsets(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, (match) => match.replace(/[^\n]/gu, " "));
}

function stripHtmlCommentsPreservingOffsets(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/gu, (match) => match.replace(/[^\n]/gu, " "));
}

function stripAllCommentsPreservingOffsets(source: string): string {
  return source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(?<![:/])\/\/[^\n]*/gu, (match) =>
    match.replace(/[^\n]/gu, " "),
  );
}

function getStyleRanges(source: string, isVue: boolean): TextRange[] {
  if (!isVue) return [{ start: 0, text: source }];
  return [...source.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gu)].map((match) => {
    const headerLength = match[0].indexOf(">") + 1;
    return { start: (match.index ?? 0) + headerLength, text: match[1] };
  });
}

function getTemplateRange(source: string): TextRange {
  const openMatch = /<template(?:\s[^>]*)?>/u.exec(source);
  const closeIndex = source.lastIndexOf("</template>");
  if (openMatch && closeIndex !== -1) {
    const start = (openMatch.index ?? 0) + openMatch[0].length;
    if (closeIndex >= start) {
      return { start, text: source.slice(start, closeIndex) };
    }
  }
  return { start: 0, text: source };
}

function scanOpeningTags(source: string, tagStartPattern: RegExp): ParsedTag[] {
  const tags: ParsedTag[] = [];
  const pattern = new RegExp(
    tagStartPattern.source,
    tagStartPattern.flags.includes("g") ? tagStartPattern.flags : `${tagStartPattern.flags}g`,
  );
  for (const match of source.matchAll(pattern)) {
    const startIndex = match.index ?? 0;
    const tagName = match[0].slice(1);
    let cursor = startIndex + match[0].length;
    let quote: '"' | "'" | undefined;
    while (cursor < source.length) {
      const ch = source[cursor];
      if (quote) {
        if (ch === "\\") {
          cursor += 2;
          continue;
        }
        if (ch === quote) quote = undefined;
        cursor += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cursor += 1;
        continue;
      }
      if (ch === ">") {
        tags.push({
          index: startIndex,
          tagName,
          attrs: source.slice(startIndex + match[0].length, cursor),
        });
        break;
      }
      cursor += 1;
    }
  }
  return tags;
}

function stripQuotedValues(attrs: string): string {
  return attrs.replace(/"[^"]*"|'[^']*'/gu, '""');
}

function collectDefinedSheetcraftTokens(root: string, files: readonly string[]): Set<string> {
  const tokens = new Set<string>();
  const tokenDeclarationPattern = /['"]?(--sheetcraft-[a-z0-9-]+)['"]?\s*:/gu;

  for (const relativeTokenFile of tokenDefinitionFiles) {
    const path = resolve(root, relativeTokenFile);
    if (!existsSync(path)) continue;
    const stripped = stripCssCommentsPreservingOffsets(readFileSync(path, "utf8"));
    for (const match of stripped.matchAll(tokenDeclarationPattern)) {
      tokens.add(match[1]);
    }
  }

  for (const file of files) {
    const relativePath = toPosixPath(relative(root, file));
    if (!relativePath.startsWith("apps/web/src/shared/")) continue;
    const stripped = stripAllCommentsPreservingOffsets(readFileSync(file, "utf8"));
    for (const match of stripped.matchAll(tokenDeclarationPattern)) {
      tokens.add(match[1]);
    }
  }

  return tokens;
}

function hasSharedFloatingOwnership(path: string): boolean {
  return toPosixPath(path).includes("/apps/web/src/shared/floating/");
}

function hasSharedMenuOwnership(relativePath: string): boolean {
  return (
    relativePath.startsWith("apps/web/src/shared/menu/") || rawMenuExceptions.has(relativePath)
  );
}

function hasSharedStyleOwnership(relativePath: string): boolean {
  return relativePath.startsWith("apps/web/src/shared/styles/");
}

function hasSharedDialogFooterOwnership(relativePath: string): boolean {
  return (
    relativePath === "apps/web/src/shared/dialog/DialogFooter.vue" ||
    hasSharedStyleOwnership(relativePath)
  );
}

function hasSharedColorOwnership(relativePath: string): boolean {
  return relativePath.startsWith("apps/web/src/shared/color/");
}

function hasSharedCellTextOwnership(relativePath: string): boolean {
  return relativePath.startsWith("apps/web/src/shared/cell-text/");
}

function staticSurfaceClasses(source: string): Map<string, number> {
  const classes = new Map<string, number>();
  const surfaceTag = /<(?:MenuSurface|FloatingPanelSurface)\b([\s\S]*?)>/gu;
  for (const tag of source.matchAll(surfaceTag)) {
    const attributes = tag[1];
    const tagIndex = tag.index ?? 0;
    for (const match of attributes.matchAll(/(?:^|\s)class\s*=\s*(["'])(.*?)\1/gu)) {
      for (const className of match[2].split(/\s+/u)) {
        if (className) classes.set(className, tagIndex);
      }
    }
    for (const match of attributes.matchAll(/:class\s*=\s*(["'])([\s\S]*?)\1/gu)) {
      for (const className of match[2].matchAll(/["']([^"']+)["']/gu)) {
        classes.set(className[1], tagIndex);
      }
    }
  }
  return classes;
}

function isSurfaceSelector(selector: string, className: string): boolean {
  const escapedClass = className.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`\\.${escapedClass}(?![-_a-zA-Z0-9])`, "u").exec(selector);
  if (!match) return false;
  const suffix = selector.slice((match.index ?? 0) + match[0].length);
  return !/[\s>+~]|::/u.test(suffix);
}

function checkSurfaceStyles(
  root: string,
  file: string,
  source: string,
  relativePath: string,
  violations: WebUiViolation[],
): void {
  if (sharedSurfaceFiles.has(relativePath)) return;
  const surfaceClasses = staticSurfaceClasses(source);
  if (surfaceClasses.size === 0) return;

  const styleBlocks = [...source.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/gu)];
  for (const style of styleBlocks) {
    const css = compileString(style[1], {
      quietDeps: true,
      url: pathToFileURL(file),
    }).css;
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      const selectors = rule[1]
        .split(",")
        .map((selector) => selector.trim())
        .filter(Boolean);
      const surfaceClass = [...surfaceClasses.keys()].find((className) =>
        selectors.some((selector) => isSurfaceSelector(selector, className)),
      );
      if (!surfaceClass) continue;
      for (const declaration of rule[2].matchAll(/(?:^|;)\s*([a-z-]+)\s*:/gu)) {
        const property = declaration[1];
        if (!protectedSurfaceProperty.test(property)) continue;
        addViolation(
          violations,
          root,
          file,
          source,
          surfaceClasses.get(surfaceClass) ?? 0,
          `Keep direct ${property} styling on MenuSurface/FloatingPanelSurface; feature surfaces may set size, placement, and layer only.`,
        );
      }
    }
  }
}

function checkTDesignOverrides(
  root: string,
  file: string,
  source: string,
  relativePath: string,
  violations: WebUiViolation[],
): void {
  if (hasSharedStyleOwnership(relativePath)) return;
  const isVue = relativePath.endsWith(".vue");
  const isStylesheet = relativePath.endsWith(".css") || relativePath.endsWith(".scss");
  if (!isVue && !isStylesheet) return;

  const ranges = getStyleRanges(source, isVue);

  for (const range of ranges) {
    const stripped = stripCssCommentsPreservingOffsets(range.text);
    for (const match of stripped.matchAll(/\.t-[a-z][a-z0-9_-]*/gu)) {
      addViolation(
        violations,
        root,
        file,
        source,
        range.start + (match.index ?? 0),
        "Keep TDesign (.t-*) overrides in apps/web/src/shared/styles/; do not style library internals locally.",
      );
    }
  }
}

function checkDisallowedFontSize(
  root: string,
  file: string,
  source: string,
  relativePath: string,
  violations: WebUiViolation[],
): void {
  const isVue = relativePath.endsWith(".vue");
  const isStylesheet = relativePath.endsWith(".css") || relativePath.endsWith(".scss");
  if (!isVue && !isStylesheet) return;

  const ranges: TextRange[] = [];
  if (isStylesheet) {
    ranges.push({ start: 0, text: stripCssCommentsPreservingOffsets(source) });
  } else {
    const styleRanges = getStyleRanges(source, true);
    const hasTemplateTag = /<template(?:\s[^>]*)?>/u.test(source);
    if (styleRanges.length === 0 && !hasTemplateTag) {
      ranges.push({ start: 0, text: stripAllCommentsPreservingOffsets(source) });
    } else {
      for (const range of styleRanges) {
        ranges.push({ start: range.start, text: stripCssCommentsPreservingOffsets(range.text) });
      }
      if (hasTemplateTag) {
        const templateRange = getTemplateRange(source);
        ranges.push({
          start: templateRange.start,
          text: stripHtmlCommentsPreservingOffsets(templateRange.text),
        });
      }
    }
  }

  for (const range of ranges) {
    for (const match of range.text.matchAll(/\bfont-size\s*:\s*11px\b/gu)) {
      addViolation(
        violations,
        root,
        file,
        source,
        range.start + (match.index ?? 0),
        "Do not use 11px interface text; use --sheetcraft-font-size-body-small (12px) or product typography tokens.",
      );
    }
  }
}

function checkSheetcraftTokenUsages(
  root: string,
  file: string,
  source: string,
  definedTokens: ReadonlySet<string>,
  violations: WebUiViolation[],
): void {
  const stripped = stripAllCommentsPreservingOffsets(source);
  const localDeclarations = new Set<string>();
  for (const match of stripped.matchAll(/['"]?(--sheetcraft-[a-z0-9-]+)['"]?\s*:/gu)) {
    localDeclarations.add(match[1]);
  }

  for (const match of stripped.matchAll(/\bvar\(\s*(--sheetcraft-(?:[a-z0-9-]+|\$\{[^}]*\})+)/gu)) {
    const token = match[1];
    if (token.startsWith("--sheetcraft-formula-reference-") && token.includes("${")) {
      continue;
    }
    if (definedTokens.has(token) || localDeclarations.has(token)) {
      continue;
    }
    addViolation(
      violations,
      root,
      file,
      source,
      match.index ?? 0,
      `Undefined CSS variable ${token}; define it in shared/styles/_{foundation,semantic,tokens}.scss or use an existing token.`,
    );
  }
}

function checkVueTemplates(
  root: string,
  file: string,
  source: string,
  relativePath: string,
  violations: WebUiViolation[],
): void {
  if (!relativePath.endsWith(".vue")) return;

  const templateRange = getTemplateRange(source);
  const templateText = stripHtmlCommentsPreservingOffsets(templateRange.text);
  const offset = templateRange.start;

  for (const match of templateText.matchAll(/<details\b/gu)) {
    addViolation(
      violations,
      root,
      file,
      source,
      offset + (match.index ?? 0),
      "Use FormatSection or TDesign Collapse for disclosures; raw <details> elements are disallowed.",
    );
  }

  if (!hasSharedColorOwnership(relativePath)) {
    for (const match of templateText.matchAll(/<input\b[^>]*\btype\s*=\s*(["'])color\1/gu)) {
      addViolation(
        violations,
        root,
        file,
        source,
        offset + (match.index ?? 0),
        'Use ColorPaletteSelect or ColorPalette instead of raw <input type="color"> controls.',
      );
    }
  }

  for (const tag of scanOpeningTags(templateText, /<T?InputNumber\b/gu)) {
    const hasPersistent = tag.attrs.includes("sheetcraft-input-number--persistent-controls");
    const hasColumn = /\btheme\s*=\s*(["'])column\1/u.test(tag.attrs);
    if (!hasPersistent || !hasColumn) {
      addViolation(
        violations,
        root,
        file,
        source,
        offset + tag.index,
        'InputNumber must set theme="column" and class="sheetcraft-input-number--persistent-controls".',
      );
    }
  }

  for (const tag of scanOpeningTags(templateText, /<[A-Za-z][A-Za-z0-9-]*(?=[\s/>])/gu)) {
    const attrNames = stripQuotedValues(tag.attrs);
    const hasVElse = /(?<![A-Za-z0-9_-])v-else(?![A-Za-z0-9_-])/u.test(attrNames);
    const hasVIf = /(?<![A-Za-z0-9_-])v-if(?![A-Za-z0-9_-])/u.test(attrNames);
    if (hasVElse && hasVIf) {
      addViolation(
        violations,
        root,
        file,
        source,
        offset + tag.index,
        "Do not place v-else and v-if on the same element; use v-else-if or separate elements.",
      );
    }
  }

  const isDialogFile =
    relativePath.endsWith("Dialog.vue") || /<(?:T?Dialog|t-dialog)\b/u.test(templateText);
  if (isDialogFile) {
    for (const tag of scanOpeningTags(templateText, /<(?:T?Button|t-button)\b/gu)) {
      const hasStaticOutline = /\bvariant\s*=\s*(["'])outline\1/u.test(tag.attrs);
      const hasDynamicOutline =
        /:variant\s*=\s*(?:"[^"]*'outline'[^"]*"|'[^']*"outline"[^']*')/u.test(tag.attrs);
      if (hasStaticOutline || hasDynamicOutline) {
        addViolation(
          violations,
          root,
          file,
          source,
          offset + tag.index,
          'Use variant="base" instead of variant="outline" on TDesign buttons inside dialogs.',
        );
      }
    }
  }
}

function checkFile(
  root: string,
  file: string,
  definedTokens: ReadonlySet<string>,
  violations: WebUiViolation[],
): void {
  const source = readFileSync(file, "utf8");
  const relativePath = toPosixPath(relative(root, file));

  if (!hasSharedFloatingOwnership(file)) {
    const floatingImport = /(?:\bfrom\s*|\bimport\s*\()(["'])@floating-ui\/(?:vue|dom)\1/gu;
    for (const match of source.matchAll(floatingImport)) {
      addViolation(
        violations,
        root,
        file,
        source,
        match.index ?? 0,
        "Import Floating UI only through shared/floating; extend its composables instead.",
      );
    }
  }

  if (!hasSharedMenuOwnership(relativePath)) {
    const rawMenu = /(?:^|[\s<])role\s*=\s*(["'])menu\1/gmu;
    for (const match of source.matchAll(rawMenu)) {
      addViolation(
        violations,
        root,
        file,
        source,
        match.index ?? 0,
        "Use MenuSurface for menu semantics; keep only its approved shared implementations raw.",
      );
    }
  }

  if (!hasSharedDialogFooterOwnership(relativePath)) {
    for (const match of source.matchAll(/\bsheetcraft-dialog-footer\b/gu)) {
      addViolation(
        violations,
        root,
        file,
        source,
        match.index ?? 0,
        "Use shared/dialog/DialogFooter instead of hand-writing .sheetcraft-dialog-footer markup or styles.",
      );
    }
  }

  if (!hasSharedCellTextOwnership(relativePath)) {
    for (const match of source.matchAll(/\bfilterFontFamilyOption\b/gu)) {
      addViolation(
        violations,
        root,
        file,
        source,
        match.index ?? 0,
        "Use FontFormatField instead of wiring filterFontFamilyOption directly in feature code.",
      );
    }
  }

  checkSurfaceStyles(root, file, source, relativePath, violations);
  checkTDesignOverrides(root, file, source, relativePath, violations);
  checkDisallowedFontSize(root, file, source, relativePath, violations);
  checkSheetcraftTokenUsages(root, file, source, definedTokens, violations);
  checkVueTemplates(root, file, source, relativePath, violations);

  const numericOverlayLayer = /\bz-index\s*:\s*(?:3[1-9]|[4-9]\d|[1-9]\d{2,})\b/gu;
  for (const match of source.matchAll(numericOverlayLayer)) {
    addViolation(
      violations,
      root,
      file,
      source,
      match.index ?? 0,
      "Use an --sheetcraft-layer-* token for global overlays; numeric z-index values above 30 are reserved.",
    );
  }
}

export function checkWebUi(root = workspaceRoot): WebUiViolation[] {
  const sourceDirectory = resolve(root, "apps/web/src");
  const files = collectSourceFiles(sourceDirectory);
  const definedTokens = collectDefinedSheetcraftTokens(root, files);
  const violations: WebUiViolation[] = [];
  for (const file of files) {
    if (toPosixPath(relative(root, file)).includes("/src/tests/")) continue;
    checkFile(root, file, definedTokens, violations);
  }
  return violations;
}

export function formatWebUiViolations(violations: readonly WebUiViolation[]): string {
  return violations
    .map((violation) => {
      const sourceLine = violation.excerpt ? `\n  ${violation.excerpt}` : "";
      return `- ${violation.file}:${violation.line} ${violation.rule}${sourceLine}`;
    })
    .join("\n");
}

function main(): void {
  const violations = checkWebUi();
  if (violations.length > 0) {
    console.error("Web UI architecture check failed:");
    console.error(formatWebUiViolations(violations));
    process.exitCode = 1;
    return;
  }
  console.log("Web UI architecture passed.");
}

if (import.meta.main) main();
