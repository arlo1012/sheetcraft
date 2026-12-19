import assert from "node:assert/strict";
import { checkCell, press, readGrid, waitForGrid } from "./browser-grid.mjs";

async function assistantStep(step, purpose) {
  const deadline = performance.now() + 8000;
  async function until(check, label) {
    do {
      const value = check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 30));
    } while (performance.now() < deadline);
    throw new Error("Assistant timed out at " + label);
  }
  const find = (selector) => until(() => document.querySelector(selector), selector);
  const click = async (selector) => (await find(selector)).click();
  const dialog = () =>
    document.querySelector(".assistant-dialog")?.closest('[role="dialog"],.t-dialog');
  const button = async (title) =>
    (
      await until(
        () =>
          [...(dialog()?.querySelectorAll("button:enabled") ?? [])].find((el) =>
            title.test(el.textContent.trim()),
          ),
        String(title),
      )
    ).click();
  async function fill(id, value) {
    const field = await find('.assistant-dialog input[id$="-' + id + '"]');
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.blur();
  }
  if (step === "preview") {
    await click('[data-workbook-file="menu"]');
    await click('[data-workspace-tool="assistant"]');
    await find(".assistant-dialog");
    const label = {
      clean: /^(清洗文本|Clean text)$/,
      chart: /^(图表建议|Suggest a chart)$/,
      report: /^(报表建议|Suggest a report)$/,
    }[purpose];
    const choose = await until(
      () =>
        [...document.querySelectorAll(".assistant-dialog label")].find((el) =>
          label.test(el.textContent.trim()),
        ),
      purpose,
    );
    choose.click();
    await fill("endpoint", location.origin + "/v1");
    await fill("model", "local-test");
    await fill("key", "temporary-example");
    await button(/^(预览请求|Preview request)$/);
    await find(".assistant-dialog__cells");
    return {
      cells: [...document.querySelectorAll(".assistant-dialog__cells li")].map((el) => [
        el.querySelector("strong").textContent,
        el.querySelector("span").textContent,
      ]),
      note: document.querySelector(".assistant-dialog__supporting").textContent,
    };
  }
  if (step === "send") {
    await button(/^(确认并发送|Confirm and send)$/);
    await find(".assistant-dialog__changes");
    return [...document.querySelectorAll(".assistant-dialog__changes dd")].map(
      (el) => el.textContent,
    );
  }
  if (step === "apply") {
    await button(/^(确认并应用|Confirm and apply)$/);
    await find('.assistant-dialog [role="status"]');
  }
  if (step === "suggest") {
    await button(/^(确认并发送|Confirm and send)$/);
    return (
      await until(() => {
        const title = dialog()?.querySelector("h3");
        return title?.textContent === "Selection suggestion" ? title : undefined;
      }, "suggestion")
    ).textContent;
  }
}

export function prepareAssistantTest() {
  const requests = [];
  return {
    plugin: {
      name: "assistant-test-model",
      configurePreviewServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url !== "/v1/chat/completions") return next();
          let body = "";
          for await (const chunk of req) body += chunk;
          const payload = JSON.parse(body);
          requests.push({
            method: req.method,
            hasExpectedKey: req.headers.authorization === "Bearer temporary-example",
            body: payload,
          });
          const input = JSON.parse(payload.messages[1].content);
          const content = input.texts
            ? { texts: ["=B1"] }
            : input.rowCount === 2
              ? { type: "column", title: "Selection suggestion", rationale: "Compare values." }
              : {
                  title: "Selection suggestion",
                  summary: "Review values.",
                  bullets: ["Compare rows."],
                };
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              choices: [{ message: { role: "assistant", content: JSON.stringify(content) } }],
            }),
          );
        });
      },
    },
    async run(send, url, report) {
      async function evaluate(expression) {
        const { result, exceptionDetails } = await send("Runtime.evaluate", {
          expression,
          returnByValue: true,
          awaitPromise: true,
        });
        if (exceptionDetails)
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      }
      const read = () => evaluate(`(${readGrid})()`);
      const step = (name, purpose = "clean") =>
        evaluate(`(${assistantStep})(${JSON.stringify(name)}, ${JSON.stringify(purpose)})`);
      await send("Page.navigate", { url });
      const { grid } = await waitForGrid(read, "idle");
      const focus = async (column, row = 0, modifiers = 0) => {
        for (const type of ["mousePressed", "mouseReleased"])
          await send("Input.dispatchMouseEvent", {
            type,
            button: "left",
            clickCount: 1,
            x: grid.x + (column + 0.5) * grid.w,
            y: grid.y + (row + 0.5) * grid.h,
            modifiers,
          });
      };
      async function close() {
        for (const type of ["rawKeyDown", "keyUp"])
          await send("Input.dispatchKeyEvent", {
            type,
            code: "Escape",
            key: "Escape",
            windowsVirtualKeyCode: 27,
          });
        await evaluate("new Promise(r=>setTimeout(r,350))");
        assert.equal(await evaluate("!!document.querySelector('.assistant-dialog')"), false);
      }
      await focus(1);
      await press(send, "9");
      await press(send, "Enter");
      await focus(0);
      for (const key of "draft") await press(send, key);
      await press(send, "Enter");
      await focus(0);
      checkCell(await read(), "A1", "draft");
      assert.deepEqual((await step("preview")).cells, [["A1", "draft"]]);
      assert.equal(requests.length, 0);
      report.steps.push("Show selected cells and destination without a request");
      assert.deepEqual(await step("send"), ["draft", "=B1"]);
      assert.equal(requests.length, 1);
      const [{ method, hasExpectedKey, body }] = requests;
      assert.equal(method, "POST");
      assert.equal(hasExpectedKey, true);
      assert.equal(body.model, "local-test");
      assert.deepEqual(
        body.messages.map((m) => m.role),
        ["system", "user"],
      );
      assert.deepEqual(JSON.parse(body.messages[1].content), { texts: ["draft"] });
      checkCell(await read(), "A1", "draft");
      report.steps.push(
        "Send only the reviewed value, verify that the proposal has not written anything",
      );
      await step("apply");
      await close();
      await focus(0);
      const current = await read();
      assert.equal(current.display, "=B1");
      await press(send, "z", 2);
      checkCell(await read(), "A1", "draft");
      await focus(1);
      checkCell(await read(), "B1", "9");
      assert.equal(requests.length, 1);
      report.steps.push("Approve once as literal text and undo without changing adjacent data");

      for (const [column, row, value] of [
        [2, 0, "7"],
        [0, 1, "2"],
        [1, 1, "3"],
        [2, 1, "4"],
        [0, 2, "5"],
        [1, 2, "6"],
        [3, 0, "8"],
      ]) {
        await focus(column, row);
        await press(send, value);
        await press(send, "Enter");
      }
      for (const [purpose, rowCount, columnCount, cells, rows] of [
        [
          "chart",
          2,
          3,
          [
            ["A1", "draft"],
            ["B1", "9"],
            ["C1", "7"],
            ["A2", "2"],
            ["B2", "3"],
            ["C2", "4"],
          ],
          [
            ["draft", 9, 7],
            [2, 3, 4],
          ],
        ],
        [
          "report",
          3,
          2,
          [
            ["A1", "draft"],
            ["B1", "9"],
            ["A2", "2"],
            ["B2", "3"],
            ["A3", "5"],
            ["B3", "6"],
          ],
          [
            ["draft", 9],
            [2, 3],
            [5, 6],
          ],
        ],
      ]) {
        await focus(0);
        await focus(columnCount - 1, rowCount - 1, 8);
        const previous = requests.length;
        const preview = await step("preview", purpose);
        assert.deepEqual(preview.cells, cells);
        assert.match(preview.note, new RegExp(`${rowCount}(?: 行)? × ${columnCount}`));
        assert.equal(requests.length, previous);
        await step("suggest");
        assert.equal(requests.length, previous + 1);
        const request = requests.at(-1);
        assert.equal(request.hasExpectedKey, true);
        assert.deepEqual(JSON.parse(request.body.messages[1].content), {
          rowCount,
          columnCount,
          rows,
        });
        await close();
      }
      await focus(3);
      checkCell(await read(), "D1", "8");
      report.steps.push(
        "Preserve 2 × 3 and 3 × 2 rectangles in row order and leave other cells local",
      );
    },
  };
}
