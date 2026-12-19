import assert from "node:assert/strict";
import { checkCell, press, readGrid, waitForGrid } from "./browser-grid.mjs";

async function assistantStep(step) {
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
    const choose = await until(
      () =>
        [...document.querySelectorAll(".assistant-dialog label")].find((el) =>
          /^(清洗文本|Clean text)$/.test(el.textContent.trim()),
        ),
      "clean operation",
    );
    choose.click();
    await fill("endpoint", location.origin + "/v1");
    await fill("model", "local-test");
    await fill("key", "temporary-example");
    await button(/^(预览请求|Preview request)$/);
    await find(".assistant-dialog__cells");
    return [...document.querySelectorAll(".assistant-dialog__cells li")].map((el) => [
      el.querySelector("strong").textContent,
      el.querySelector("span").textContent,
    ]);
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
          requests.push({
            method: req.method,
            hasExpectedKey: req.headers.authorization === "Bearer temporary-example",
            body: JSON.parse(body),
          });
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              choices: [
                { message: { role: "assistant", content: JSON.stringify({ texts: ["=B1"] }) } },
              ],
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
      const step = (name) => evaluate(`(${assistantStep})("${name}")`);
      await send("Page.navigate", { url });
      const { grid } = await waitForGrid(read, "idle");
      const focus = async (column) => {
        for (const type of ["mousePressed", "mouseReleased"])
          await send("Input.dispatchMouseEvent", {
            type,
            button: "left",
            clickCount: 1,
            x: grid.x + (column + 0.5) * grid.w,
            y: grid.y + grid.h / 2,
          });
      };
      await focus(1);
      await press(send, "9");
      await press(send, "Enter");
      await focus(0);
      for (const key of "draft") await press(send, key);
      await press(send, "Enter");
      await focus(0);
      checkCell(await read(), "A1", "draft");
      assert.deepEqual(await step("preview"), [["A1", "draft"]]);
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
      await send("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        code: "Escape",
        key: "Escape",
        windowsVirtualKeyCode: 27,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        code: "Escape",
        key: "Escape",
        windowsVirtualKeyCode: 27,
      });
      await evaluate("new Promise(r=>setTimeout(r,350))");
      assert.equal(await evaluate("!!document.querySelector('.assistant-dialog')"), false);
      await focus(0);
      const current = await read();
      assert.equal(current.display, "=B1");
      await press(send, "z", 2);
      checkCell(await read(), "A1", "draft");
      await focus(1);
      checkCell(await read(), "B1", "9");
      assert.equal(requests.length, 1);
      report.steps.push("Approve once as literal text and undo without changing adjacent data");
    },
  };
}
