import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import type { XlsmInspection } from "@sheetcraft/xlsx-io";
import { afterEach, expect, test, vi } from "vitest";
import XlsmInspectionDialog from "../../../../modules/workbook-xlsx/components/XlsmInspectionDialog.vue";
import { inspectXlsmFile } from "../../../../modules/workbook-xlsx/xlsm-inspection";
import { downloadBlob } from "../../../../shared/files/download";
import { createAppI18n } from "../../../../shared/i18n";

vi.mock("../../../../modules/workbook-xlsx/xlsm-inspection", { spy: true });
vi.mock("../../../../shared/files/download", () => ({ downloadBlob: vi.fn() }));

const mounted: Array<{ unmount(): void }> = [];
const metadata: XlsmInspection = {
  worksheets: [{ name: "<script>Costs</script>", visibility: "veryHidden" }],
  macroProject: "present",
  signaturePart: "present",
  macroSheetCount: 1,
  canSaveMacroEnabled: false,
};

function openDialog(locale: "en-US" | "zh-CN" = "en-US") {
  const wrapper = mount(XlsmInspectionDialog, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(locale)] },
    props: { visible: true },
  });
  mounted.push(wrapper);
  return wrapper;
}

async function chooseFile(file: File) {
  const input = new DOMWrapper(document.body).get<HTMLInputElement>("[data-xlsm-file-input]");
  Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
  await input.trigger("change");
  await flushPromises();
}

async function clickButton(label: string) {
  const button = new DOMWrapper(document.body)
    .findAll("button")
    .find((entry) => entry.text() === label);
  expect(button).toBeDefined();
  await button!.trigger("click");
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.resetAllMocks();
  document.body.replaceChildren();
});

test("shows localized statuses and downloads the same original File without converting it", async () => {
  vi.mocked(inspectXlsmFile).mockResolvedValue(metadata);
  openDialog("zh-CN");
  expect(inspectXlsmFile).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("无法另存为启用宏的工作簿");
  const file = new File([new Uint8Array([1, 2, 3])], "original.xlsm");
  await chooseFile(file);

  expect(document.body.textContent).toContain("已找到关联的 VBA 项目部件");
  expect(document.body.textContent).toContain("签名有效性未经验证");
  expect(document.body.textContent).toContain("深度隐藏");
  expect(document.body.textContent).toContain("<script>Costs</script>");
  expect(document.body.querySelector("script")).toBeNull();
  await clickButton("下载原件");
  expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(file, "original.xlsm");
});

test("keeps the original downloadable when metadata inspection fails", async () => {
  vi.mocked(inspectXlsmFile).mockRejectedValue(new Error("internal untrusted content"));
  openDialog();
  const file = new File(["untouched"], "failed.xlsm");
  await chooseFile(file);
  expect(document.body.textContent).toContain("could not be inspected");
  expect(document.body.textContent).not.toContain("internal untrusted content");
  await clickButton("Download original");
  expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(file, "failed.xlsm");
});

test("aborts and ignores a late result after closing", async () => {
  let complete!: (inspection: XlsmInspection) => void;
  vi.mocked(inspectXlsmFile).mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const dialog = openDialog();
  await chooseFile(new File(["source"], "pending.xlsm"));
  expect(document.body.textContent).toContain("Inspecting workbook metadata");
  await clickButton("Close");
  expect(dialog.emitted("update:visible")).toEqual([[false]]);
  expect(vi.mocked(inspectXlsmFile).mock.calls[0]?.[1].aborted).toBe(true);
  complete(metadata);
  await flushPromises();
  expect(document.body.textContent).not.toContain("Costs");
  expect(document.body.textContent).not.toContain("Download original");
});
