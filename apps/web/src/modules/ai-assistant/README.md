# Formula explanation, text cleaning, and suggestions

Import the client from model-client.ts. The workspace host owns model settings, the chosen cells, send approval, review of the reply, and any subsequent edit. Creating a client makes no request. Each method call sends one request.

## Host contract

| Call                                  | Selected data sent                                       | Validated result                                                    |
| ------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| explain(formulas, signal?)            | Formula source strings                                   | One explanation per input, in order                                 |
| clean(texts, signal?)                 | Selected text strings                                    | One replacement string per input, in order                          |
| suggest("chart", selection, signal?)  | Rectangle dimensions and selected text or finite numbers | Chart type from column, bar, line, or pie, plus title and rationale |
| suggest("report", selection, signal?) | Rectangle dimensions and selected text or finite numbers | Title, summary, and one to eight bullet strings                     |

Resolve the selection in the host and pass its values explicitly. For explanations, pass formula source strings without reading the referenced cells for the request. For chart and report suggestions, pass `{ rowCount, columnCount, cells }` with the values in row order. The client serializes the dimensions and `rows`, ordered from top to bottom and left to right. Recheck the original selection before handling an asynchronous result. Render reply strings as text. Apply accepted cleaning values through the workbook command boundary as literal cell contents, including strings beginning with an equals sign. Use the original selection for any later chart or report action.

## Dialog integration

Mount `AssistantDialog.vue` with `visible` and `openSelection`. Handle `update:visible` in the workspace. The host returns an `AssistantSelection` for the chosen task after checking permissions and the original selection. Only the host implements workbook edits through `previewClean` and `approve`.

The English and Chinese dialog previews the same 1–100 cells, endpoint, and model before making a request. Cleaning requires a second confirmation with the reviewed text differences. Explanation, chart and report results are read-only. The key is cleared on close. The endpoint and model name live in component memory.

Closing, cancellation, a changed selection, or the end of the 60-second authorization disposes its snapshot and cancels pending work. The dialog checks the snapshot again before sending, after a model reply, and before approving a clean edit. The client also limits each call to 60 seconds and ends the wait on abort if an adapter never resolves.

The built-in transport uses fetch to post to the supplied OpenAI-compatible Chat Completions URL. A full URL ending in /chat/completions is used as provided. For a base such as http://localhost:1234/v1, the transport appends /chat/completions. The bare server origin uses /v1/chat/completions. A temporary key is passed in the Authorization header for that request. The module keeps configuration in memory for the client's lifetime. Keep client creation and key lifetime tied to the host connection settings. Browser CORS and mixed-content policy apply.

## Custom adapter

Pass createModelClient({ adapter }) with a trusted ModelAdapter. Implement complete({ system, input }, signal?) and return the assistant's JSON text. The input is the selected data serialized as JSON. The adapters own their connection settings. They receive no transport settings from the client.

The system message describes the JSON schema and treats the cell contents as data. The client parses replies with exact field names, bounded text, and the original item count for explanations and cleaning. A malformed response or a model tool call produces a fixed diagnostic. The host can branch on ModelClientError.code and inspect the HTTP status for the built-in adapter.

The loopback tests exercise the actual fetch request, cancellation, HTTP failures and redirect handling. Separate adapter tests check malformed replies, injected instructions and attempts to return ranges or actions.
