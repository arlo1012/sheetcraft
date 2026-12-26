/** A known appearance/layout mismatch that live actions can report explicitly. */
export class UnsupportedPicturePaintError extends Error {
  readonly code = "unsupported-picture-reflection";
  constructor() {
    super("Framed picture reflection is not supported by this prepared painter.");
    this.name = "UnsupportedPicturePaintError";
  }
}
