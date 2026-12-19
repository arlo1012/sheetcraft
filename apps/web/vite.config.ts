import { dictionaryAliases, regionalDictionaryAssets } from "./dictionary-assets.ts";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue(), regionalDictionaryAssets({ includeLicenses: true })],
  // The app uses the global composition API. Keep the message compiler for
  // lazy dictionaries, but omit legacy instances and unused template helpers.
  define: {
    __VUE_I18N_LEGACY_API__: false,
    __VUE_I18N_FULL_INSTALL__: false,
  },
  resolve: { alias: dictionaryAliases },
  optimizeDeps: {
    // These workspace packages publish from dist. Keep them out of the dependency
    // optimizer so Vite observes their rebuilt output during development.
    exclude: ["@sheetcraft/core", "@sheetcraft/sheet-engine", "@sheetcraft/xlsx-io"],
  },
  worker: {
    format: "es",
    plugins: () => [regionalDictionaryAssets()],
    rolldownOptions: {
      output: { chunkFileNames: "assets/worker-[name]-[hash].js" },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // Preserve initialization order across grid, image and TDesign chunks.
        strictExecutionOrder: true,
        codeSplitting: {
          groups: [
            {
              name: "chart-runtime",
              test: /node_modules[\\/](?:echarts[\\/](?:charts|components|renderers|lib[\\/](?:chart|component|renderer|coord|data|visual|layout|action))|zrender[\\/]lib[\\/](?:svg|canvas|graphic|animation|vml))/,
              priority: 36,
            },
            {
              name: "katex-runtime",
              test: /node_modules[\\/]katex[\\/]/,
              priority: 36,
            },
            {
              name: "docx-runtime",
              test: /node_modules[\\/](?:docx-preview|jszip)[\\/]/,
              priority: 36,
            },
            {
              name: "vue-runtime",
              test: /node_modules[\\/](?:@vue|vue|vue-i18n|@floating-ui)[\\/]/,
              priority: 35,
            },
            {
              // TDesign shares internal modules across components, including eager constants.
              name: "tdesign",
              test: /node_modules[\\/](?:lodash(?:-es)?|@popperjs|dayjs|clipboard|tdesign-icons-vue-next|@tdesign-vue-next|tdesign-vue-next|sortablejs)[\\/]/,
              priority: 32,
            },
            {
              name: "icons",
              test: /node_modules[\\/]lucide-vue-next[\\/]/,
              priority: 20,
            },
            {
              name: "sheet-core",
              // Optional collaboration and script entrypoints follow their own consumers.
              test: /packages[\\/]core[\\/]dist[\\/](?!(?:collaboration|automation)[\\/])/,
              priority: 18,
            },
            {
              name: "sheet-engine",
              test: /packages[\\/]sheet-engine[\\/]dist[\\/]/,
              priority: 17,
            },
            {
              name: "sheet-grid",
              test: /apps[\\/]web[\\/]src[\\/]modules[\\/](?:sheet-grid|sheet-rendering)[\\/](?:canvas|rendering|composables|components[\\/](?:SheetGrid|SheetSurface|CellEditor|SheetFreezeHandles|SheetCellNotice|SheetCellErrorMenu|SheetDataControls|SheetHorizontalScrollbar|SheetGridObjectsOverlay|SheetGridPageLayoutOverlay)\.vue|(?!components[\\/]).+\.ts)/,
              priority: 15,
            },
            {
              name: "sheet-objects-runtime",
              test: /apps[\\/]web[\\/]src[\\/](?:modules[\\/]sheet-drawings[\\/](?!components[\\/]|equation[\\/]).+\.ts|modules[\\/]sheet-images[\\/](?!components[\\/]).+\.ts|shared[\\/]images[\\/].+\.ts|modules[\\/]charts[\\/](?!components[\\/]|chart-runtime|chart-option|chart-print-presentation).+\.ts)/,
              priority: 14,
            },
            {
              name: "workspace-controllers",
              // Group persistent hosts without pulling their async dialogs into the first page.
              test: /apps[\\/]web[\\/]src[\\/]app[\\/](?:composables[\\/]|hosts[\\/]\w+Host\.vue)/,
              priority: 13,
            },
          ],
        },
      },
    },
  },
  server: {
    host: "0.0.0.0",
    port: 7200,
    strictPort: true,
  },
  preview: {
    host: "0.0.0.0",
    port: 7200,
  },
});
