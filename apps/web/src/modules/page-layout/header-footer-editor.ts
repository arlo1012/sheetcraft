import type {
  SheetHeaderFooterOptions,
  SheetHeaderFooterParts,
  SheetPageSetup,
} from "@sheetcraft/core/page-setup";
import type { HeaderFooterField, HeaderFooterFormat } from "./header-footer-text";

export type HeaderFooterVariant = "odd" | "first" | "even";
export const HEADER_FOOTER_SECTIONS = ["header", "footer"] as const;
export const HEADER_FOOTER_PARTS = ["left", "center", "right"] as const;
export type HeaderFooterSection = (typeof HEADER_FOOTER_SECTIONS)[number];
export type HeaderFooterPart = (typeof HEADER_FOOTER_PARTS)[number];

export type HeaderFooterEditTarget = {
  section: HeaderFooterSection;
  part: HeaderFooterPart;
  variant: HeaderFooterVariant;
};

export type HeaderFooterEditContext = {
  section: HeaderFooterSection;
  part: HeaderFooterPart;
  variant: HeaderFooterVariant;
  pageNumber?: number;
  format: HeaderFooterFormat;
};

export type HeaderFooterEditorAction =
  | { type: "insertField"; field: HeaderFooterField }
  | { type: "format"; patch: Partial<HeaderFooterFormat> }
  | { type: "finish" }
  | { type: "cancel" };

export function getPageHeaderFooterVariant(
  options: SheetHeaderFooterOptions,
  pageNumber: number,
): HeaderFooterVariant {
  if (options.differentFirst && pageNumber === 1) return "first";
  if (options.differentOddEven && pageNumber % 2 === 0) return "even";
  return "odd";
}

export function getHeaderFooterParts(
  setup: SheetPageSetup,
  options: SheetHeaderFooterOptions,
  variant: HeaderFooterVariant,
  section: HeaderFooterSection,
): SheetHeaderFooterParts {
  if (variant === "odd") return setup[section];
  if (variant === "first") return section === "header" ? options.firstHeader : options.firstFooter;
  return section === "header" ? options.evenHeader : options.evenFooter;
}

export const HEADER_FOOTER_PART_NAMES = {
  left: "Left",
  center: "Center",
  right: "Right",
} as const satisfies Record<HeaderFooterPart, string>;
