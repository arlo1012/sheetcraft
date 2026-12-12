import { createApp } from "vue";
import "tdesign-vue-next/es/style/index.css";
import App from "./app/App.vue";
import "./shared/styles/index.scss";
import { createAppI18nAsync, resolveInitialLocale } from "./shared/i18n";
import { loadAppMessages } from "./app/i18n/catalog";

const i18n = await createAppI18nAsync(resolveInitialLocale(), loadAppMessages);
createApp(App).use(i18n).mount("#app");
