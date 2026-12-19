import type { ImageAssetStore } from "../../../modules/image-assets/imageAssetStore";
import {
  prepareWorkbookBundleFile,
  stageWorkbookBundleImages,
} from "../../../modules/workbook-persistence/workbookJsonTransfer";

export async function readWorkbookBundleFile(
  file: Pick<File, "text">,
  assetStore: ImageAssetStore,
) {
  const { workbook, assets } = await prepareWorkbookBundleFile(file);
  await stageWorkbookBundleImages(assets, assetStore);
  return workbook;
}
