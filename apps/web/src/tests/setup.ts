import { enUS } from "../app/i18n/messages/en-US";
import { zhCN } from "../app/i18n/messages/zh-CN";
import { seedLocaleMessagesForTests } from "../shared/i18n";

seedLocaleMessagesForTests("en-US", enUS);
seedLocaleMessagesForTests("zh-CN", zhCN);
