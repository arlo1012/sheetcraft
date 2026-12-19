import { replaceTextByCell, type ReviewTextCell } from "../../shared/workbook-text-edits";
export {
  collectReviewText,
  createReviewTextCommand,
  type ReviewTextCell,
} from "../../shared/workbook-text-edits";
export type TextReviewScope = "selection" | "sheet" | "workbook";
export type TextReviewMode = "spelling" | "to-simplified" | "to-traditional";
export type SpellingLanguage = "en-US" | "en-GB";
export type TextReviewIssue = {
  cell: number;
  start: number;
  end: number;
  word: string;
  suggestions: string[];
};
export type TextConversion = { cell: number; text: string };
export type TextReviewResult = {
  issues: TextReviewIssue[];
  conversions: TextConversion[];
  truncated: boolean;
};
export type TextReviewRequest = {
  cells: ReviewTextCell[];
  mode: TextReviewMode;
  language: SpellingLanguage;
  ignored: string[];
};

export function replaceSpellingIssues(
  cells: readonly ReviewTextCell[],
  issues: readonly TextReviewIssue[],
  replacement: string,
): TextConversion[] {
  return replaceTextByCell(cells, issues, () => replacement);
}
