import { dictionaryAliases } from "./dictionary-assets.ts";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue()],
  resolve: { alias: dictionaryAliases },
  optimizeDeps: {
    // These workspace packages publish from dist. Keep them out of the dependency
    // optimizer so Vite observes their rebuilt output during development.
    exclude: ["@sheetcraft/core", "@sheetcraft/sheet-engine", "@sheetcraft/xlsx-io"],
  },
  worker: {
    format: "es",
    rolldownOptions: {
      output: { chunkFileNames: "assets/worker-[name]-[hash].js" },
    },
  },
  build: {
    rolldownOptions: {
      output: {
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
              name: "vendor-tdesign-shared",
              test: /node_modules[\\/](?:lodash(?:-es)?|@popperjs|dayjs|clipboard|tdesign-icons-vue-next|@tdesign-vue-next|tdesign-vue-next[\\/](?:es|lib)[\\/](?:_common|common|common-components|hooks|utils|config-provider|locale|style|tag))/,
              priority: 32,
              includeDependenciesRecursively: false,
            },
            {
              name: "tdesign-image-viewer",
              test: /node_modules[\\/]tdesign-vue-next[\\/](?:es|lib)[\\/]image-viewer[\\/]/,
              priority: 28,
              includeDependenciesRecursively: false,
            },
            {
              name: "tdesign-image",
              test: /node_modules[\\/]tdesign-vue-next[\\/](?:es|lib)[\\/]image[\\/]/,
              priority: 27,
              includeDependenciesRecursively: false,
            },
            {
              name: "tdesign",
              test: /node_modules[\\/]tdesign-vue-next[\\/](?:es|lib)[\\/](?:button|message|input|popup|tooltip|loading|select|select-input|radio|checkbox|input-number|dialog|textarea|alert|color-picker|switch)[\\/]/,
              priority: 25,
              includeDependenciesRecursively: false,
            },
            {
              name: "tdesign-table",
              test: /node_modules[\\/](?:tdesign-vue-next[\\/](?:es|lib)[\\/](?:table|pagination)[\\/]|sortablejs[\\/])/,
              priority: 24,
              includeDependenciesRecursively: false,
            },
            {
              name: "tdesign-date-picker",
              test: /node_modules[\\/]tdesign-vue-next[\\/](?:es|lib)[\\/](?:date-picker|time-picker)[\\/]/,
              priority: 24,
              includeDependenciesRecursively: false,
            },
            {
              name: "icons",
              test: /node_modules[\\/]lucide-vue-next[\\/]/,
              priority: 20,
            },
            {
              name: "sheet-core",
              test: /packages[\\/]core[\\/]dist[\\/]/,
              priority: 18,
            },
            {
              name: "sheet-engine",
              test: /packages[\\/]sheet-engine[\\/]dist[\\/]/,
              priority: 17,
            },
            {
              name: "sheet-grid",
              test: /apps[\\/]web[\\/]src[\\/]modules[\\/]sheet-grid[\\/](?:canvas|rendering|composables|components[\\/](?:SheetGrid|SheetSurface|CellEditor|SheetFreezeHandles|SheetCellNotice|SheetCellErrorMenu|SheetDataControls|SheetHorizontalScrollbar|SheetGridObjectsOverlay|SheetGridPageLayoutOverlay)\.vue|(?!components[\\/]).+\.ts)/,
              priority: 15,
            },
            {
              name: "sheet-objects-runtime",
              test: /apps[\\/]web[\\/]src[\\/](?:modules[\\/]sheet-drawings[\\/](?!components[\\/]|equation[\\/]).+\.ts|modules[\\/]sheet-images[\\/](?!components[\\/]).+\.ts|shared[\\/]images[\\/].+\.ts|modules[\\/]charts[\\/](?!components[\\/]|chart-runtime|chart-option|chart-print-presentation).+\.ts)/,
              priority: 14,
            },
            {
              name: "workspace-controllers",
              test: /apps[\\/]web[\\/]src[\\/]app[\\/](?:composables|hosts)[\\/]/,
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
