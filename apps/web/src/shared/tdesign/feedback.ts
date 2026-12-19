import { MessagePlugin } from "tdesign-vue-next/es/message";
import { useWorkspaceRuntime, type WorkspaceNotifier } from "../runtime/workspace-runtime";

export const notifyWithTDesign: WorkspaceNotifier = (level, message) =>
  MessagePlugin[level](message);

/** Standalone dialogs can also run outside a workspace. */
export function useWorkspaceNotifier(): WorkspaceNotifier {
  return useWorkspaceRuntime()?.notify ?? notifyWithTDesign;
}
