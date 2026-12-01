import { createApp } from "vue";
import "tdesign-vue-next/es/style/index.css";
import App from "./app/App.vue";
import "./shared/styles/index.scss";
import { createAppI18nAsync } from "./shared/i18n";

const i18n = await createAppI18nAsync();
createApp(App).use(i18n).mount("#app");
