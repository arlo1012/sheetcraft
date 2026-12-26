import { unzipSync } from "fflate";
import { isInlineSheetAttachment, type SheetAttachment } from "@sheetcraft/core/sheet-attachments";
import type { AttachmentAssetStore } from "../../shared/attachments/attachmentAssetStore";
import {
  decodeAttachmentBytes,
  resolveAttachmentBytes,
} from "../../shared/attachments/attachment-bytes";

export type WordAttachmentPreview = { html: string; width: number };
const previews = new WeakMap<SheetAttachment, Promise<WordAttachmentPreview | undefined>>();
const printTexts = new WeakMap<SheetAttachment, string | null>();
const wordMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_WORD_PRINT_TEXT_LENGTH = 20_000;

export function isWordAttachment(attachment: SheetAttachment) {
  return attachment.mimeType === wordMime || /\.docx$/i.test(attachment.filename);
}

function assertSafeWordZip(bytes: Uint8Array): void {
  // Read ZIP directory sizes without inflating entries before reading XML or rendering.
  let expanded = 0;
  let parts = 0;
  unzipSync(bytes, {
    filter(entry) {
      expanded += entry.originalSize;
      if (
        ++parts > 4096 ||
        expanded > 64 * 1024 * 1024 ||
        (/\.(?:xml|rels)$/i.test(entry.name) && entry.originalSize > 8 * 1024 * 1024)
      )
        throw new RangeError("Document exceeds the embedded preview size.");
      return false;
    },
  });
}

function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      if (entity === "amp") return "&";
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      const codePoint = entity.startsWith("#x")
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      if (
        !Number.isInteger(codePoint) ||
        codePoint < 0 ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      )
        return match;
      return String.fromCodePoint(codePoint);
    },
  );
}

/** Extracts bounded plain text from word/document.xml bytes for synchronous print and PDF output. */
export function wordAttachmentPrintTextFromBytes(bytes: Uint8Array): string | undefined {
  try {
    assertSafeWordZip(bytes);
    const extracted = unzipSync(bytes, {
      filter: (entry) => entry.name === "word/document.xml",
    });
    const documentXml = extracted["word/document.xml"];
    if (!documentXml) return undefined;
    const xml = new TextDecoder("utf-8").decode(documentXml);
    const paragraphs: string[] = [];
    for (const rawParagraph of xml.split("</w:p>")) {
      let line = "";
      for (const token of rawParagraph.matchAll(
        /<w:tab\b[^>]*\/?>|<w:(?:br|cr)\b[^>]*\/?>|<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g,
      )) {
        if (token[1] !== undefined) line += decodeXmlEntities(token[1]);
        else if (token[0].startsWith("<w:tab")) line += "\t";
        else line += "\n";
      }
      paragraphs.push(line);
    }
    while (paragraphs.length && !paragraphs[0]!.trim()) paragraphs.shift();
    while (paragraphs.length && !paragraphs.at(-1)!.trim()) paragraphs.pop();
    const text = paragraphs.join("\n").slice(0, MAX_WORD_PRINT_TEXT_LENGTH);
    return text.trim() ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Extracts bounded plain text from word/document.xml for synchronous print and PDF output. */
export function wordAttachmentPrintText(
  attachment: SheetAttachment,
  resolvedBytes?: Uint8Array,
): string | undefined {
  if (!isWordAttachment(attachment)) return undefined;
  const cached = printTexts.get(attachment);
  if (cached !== undefined) return cached ?? undefined;
  if (resolvedBytes === undefined && !isInlineSheetAttachment(attachment)) return undefined;
  let bytes: Uint8Array;
  try {
    bytes = resolvedBytes ?? decodeAttachmentBytes((attachment as { data: string }).data);
  } catch {
    printTexts.set(attachment, null);
    return undefined;
  }
  const result = wordAttachmentPrintTextFromBytes(bytes) ?? null;
  printTexts.set(attachment, result);
  return result ?? undefined;
}

function pixels(length: string): number {
  const value = Number.parseFloat(length);
  return Number.isFinite(value) ? value * (length.endsWith("pt") ? 4 / 3 : 1) : 0;
}

async function renderWordPreviewFromBytes(
  bytes: Uint8Array,
): Promise<WordAttachmentPreview | undefined> {
  try {
    assertSafeWordZip(bytes);
    const { renderAsync } = await import("docx-preview");
    const content = document.createElement("div"),
      styles = document.createElement("div");
    await renderAsync(bytes, content, styles, {
      className: "embedded-word",
      inWrapper: false,
      breakPages: false,
      ignoreHeight: true,
      ignoreFonts: true,
      renderHeaders: false,
      renderFooters: false,
      renderAltChunks: false,
      useBase64URL: true,
    });
    const section = content.querySelector<HTMLElement>("section.embedded-word");
    if (!section) return;
    const width =
      pixels(section.style.width) -
      pixels(section.style.paddingLeft) -
      pixels(section.style.paddingRight);
    // The embedded document is a passive preview. Its links are text until opened in a document editor.
    for (const link of content.querySelectorAll("a")) {
      link.removeAttribute("href");
      link.removeAttribute("target");
      link.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
    }
    const sheetStyles = [...styles.querySelectorAll("style")]
      .map((style) => style.textContent.replaceAll("<", "\\3c "))
      .join("\n");
    const html = `<!doctype html><html><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
      <style>${sheetStyles}</style><style>
        html,body{margin:0;background:#fff;color:#111;}
        body>section.embedded-word{padding:0!important;margin:0!important;width:100%!important;min-height:0!important;box-shadow:none;overflow-wrap:break-word;}
        img,svg{max-width:100%;}
      </style></head><body>${content.innerHTML}</body></html>`;
    return { html, width: width > 0 ? Math.round(width) : 360 };
  } catch {
    // An encrypted, damaged or unsupported package remains a downloadable attachment.
    return undefined;
  }
}

async function renderWordPreview(
  attachment: SheetAttachment,
  store?: AttachmentAssetStore,
): Promise<WordAttachmentPreview | undefined> {
  try {
    const bytes = await resolveAttachmentBytes(attachment, store);
    return await renderWordPreviewFromBytes(bytes);
  } catch {
    // An encrypted, damaged, missing or unsupported package remains a downloadable attachment.
    return undefined;
  }
}

export function readWordAttachmentPreview(
  attachment: SheetAttachment,
  store?: AttachmentAssetStore,
): Promise<WordAttachmentPreview | undefined> {
  if (!isWordAttachment(attachment)) return Promise.resolve(undefined);
  if (!isInlineSheetAttachment(attachment) && !store) return Promise.resolve(undefined);
  let result = previews.get(attachment);
  if (!result) {
    result = renderWordPreview(attachment, store);
    previews.set(attachment, result);
  }
  return result;
}

async function measureWordPreview(preview: WordAttachmentPreview | undefined) {
  if (!preview) return;
  const frame = document.createElement("iframe");
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;left:0;top:0;border:0;width:${preview.width}px;height:1px`;
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = () => reject(new Error("Unable to measure document preview."));
      frame.srcdoc = preview.html;
      document.body.append(frame);
    });
    // Embed at content height, up to one 11-inch page. The viewer scrolls the full document.
    const height = frame.contentDocument?.body.scrollHeight;
    return height
      ? { width: preview.width, height: Math.max(24, Math.min(1056, Math.ceil(height))) }
      : undefined;
  } catch {
    return undefined;
  } finally {
    frame.remove();
  }
}

export async function wordAttachmentDimensionsFromBytes(
  bytes: Uint8Array,
  display: SheetAttachment["display"],
) {
  if (display !== "document") return;
  return measureWordPreview(await renderWordPreviewFromBytes(bytes));
}

export async function wordAttachmentDimensions(
  attachment: SheetAttachment,
  store?: AttachmentAssetStore,
) {
  if (attachment.display !== "document") return;
  return measureWordPreview(await readWordAttachmentPreview(attachment, store));
}
