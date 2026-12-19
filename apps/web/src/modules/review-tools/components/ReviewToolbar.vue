<script setup lang="ts">
import {
  SpellCheck,
  FileSearch,
  KeyRound,
  LockKeyhole,
  SquarePen,
  BookLock,
  FileLock2,
  FileKey2,
  MessageSquarePlus,
  MessageSquareText,
  CheckCircle2,
  Pencil,
  Trash2,
  ChevronUp,
  ChevronDown,
} from "lucide-vue-next";
import { computed } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import TextConversionMenu from "./TextConversionMenu.vue";
import NoteResetMenu from "./NoteResetMenu.vue";
import NoteVisibilityMenu from "./NoteVisibilityMenu.vue";
import RibbonToolbar from "../../../shared/ribbon/RibbonToolbar.vue";

export interface ReviewToolbarActions {
  readonly textReviewEnabled?: boolean;
  spelling(): void;
  convertText(mode: "to-simplified" | "to-traditional", scope: "sheet" | "workbook"): void;
  encryptDocument(): void;
  editNote(): void;
  deleteNotes(): void;
  previousNote(): void;
  nextNote(): void;
  toggleNote(): void;
  showAllNotes(): void;
  hideAllNotes(): void;
  resetNoteBox(mode: "position" | "size" | "all"): void;
  newComment?(): void;
  replyComment?(): void;
  toggleCommentResolved?(): void;
  deleteCommentThread?(): void;
  previousComment?(): void;
  nextComment?(): void;
  toggleProtection(): void;
  toggleCellsLock(): void;
  editableRanges(): void;
  toggleWorkbookProtection(): void;
}

const props = withDefaults(
  defineProps<{
    actions: ReviewToolbarActions;
    proofread: () => void;

    busy: boolean;
    canLockCells?: boolean;
    lockedState?: boolean | "mixed";
    structureProtected?: boolean;
    readOnly: boolean;
    objectsReadOnly?: boolean;
    hasNote: boolean;
    hasNotes: boolean;
    hasSelectedNotes?: boolean;
    showActiveNote: boolean;
    hasComment?: boolean;
    hasComments?: boolean;
    hasSelectedComments?: boolean;
    isCommentResolved?: boolean;
    editSessionId?: string;
  }>(),
  {
    hasSelectedNotes: undefined,
    hasComment: false,
    hasComments: false,
    hasSelectedComments: undefined,
    isCommentResolved: false,
    editSessionId: undefined,
    objectsReadOnly: undefined,
  },
);

const { t } = useAppI18n();
const canDeleteNotes = computed(() => props.hasSelectedNotes ?? props.hasNote);
const canDeleteComments = computed(() => props.hasSelectedComments ?? props.hasComment);
const noteActionLabel = computed(() => t(props.hasNote ? "review.editNote" : "review.newNote"));
const commentActionLabel = computed(() =>
  t(props.hasComment ? "review.replyComment" : "review.newComment"),
);
const commentResolveLabel = computed(() =>
  t(props.isCommentResolved ? "review.reopenComment" : "review.resolveComment"),
);
const protectionLabel = computed(() =>
  t(props.readOnly ? "review.unprotectSheet" : "review.protectSheet"),
);
</script>

<template>
  <RibbonToolbar
    class="review-toolbar"
    :label="t('review.title')"
    :data-cell-edit-session="editSessionId"
  >
    <section
      class="review-toolbar__group"
      role="group"
      data-ribbon-group="review-proofreading"
      :aria-label="t('review.groupProofreading')"
    >
      <RibbonButton
        variant="tall"
        :disabled="busy"
        :label="t('wordProof.title')"
        :text="t('wordProof.title')"
        data-review-action="proofread"
        @activate="proofread"
        ><FileSearch
      /></RibbonButton>
      <RibbonButton
        v-if="actions.textReviewEnabled !== false"
        variant="tall"
        :disabled="busy"
        :label="t('review.spelling')"
        :text="t('review.spelling')"
        data-review-action="spelling"
        @activate="actions.spelling"
        ><SpellCheck
      /></RibbonButton>
    </section>
    <section
      class="review-toolbar__group"
      role="group"
      data-ribbon-group="review-notes"
      :aria-label="t('review.groupNotes')"
    >
      <RibbonButton
        variant="tall"
        :disabled="busy || (objectsReadOnly ?? readOnly)"
        :label="noteActionLabel"
        :text="noteActionLabel"
        data-review-action="edit-note"
        @activate="actions.editNote"
        ><Pencil v-if="hasNote" /><MessageSquarePlus v-else
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :disabled="busy || (objectsReadOnly ?? readOnly) || !canDeleteNotes"
        :label="t('review.deleteNotes')"
        :text="t('review.deleteNotes')"
        data-review-action="delete-notes"
        @activate="actions.deleteNotes"
        ><Trash2
      /></RibbonButton>
      <div class="review-toolbar__stack">
        <RibbonButton
          :disabled="busy || !hasNotes"
          :label="t('review.previousNote')"
          :text="t('review.previousNote')"
          data-review-action="previous-note"
          @activate="actions.previousNote"
          ><ChevronUp
        /></RibbonButton>
        <RibbonButton
          :disabled="busy || !hasNotes"
          :label="t('review.nextNote')"
          :text="t('review.nextNote')"
          data-review-action="next-note"
          @activate="actions.nextNote"
          ><ChevronDown
        /></RibbonButton>
      </div>
      <div class="review-toolbar__stack">
        <NoteResetMenu
          :disabled="busy || (objectsReadOnly ?? readOnly) || !hasNote"
          @reset="actions.resetNoteBox"
        />
        <NoteVisibilityMenu
          :disabled="busy || !hasNotes"
          :has-note="hasNote"
          :show-active-note="showActiveNote"
          @toggle="actions.toggleNote"
          @show-all="actions.showAllNotes"
          @hide-all="actions.hideAllNotes"
        />
      </div>
    </section>
    <section
      class="review-toolbar__group"
      role="group"
      data-ribbon-group="review-comments"
      :aria-label="t('review.groupComments')"
    >
      <RibbonButton
        variant="tall"
        :disabled="busy || (objectsReadOnly ?? readOnly)"
        :label="commentActionLabel"
        :text="commentActionLabel"
        data-review-action="edit-comment"
        @activate="hasComment ? actions.replyComment?.() : actions.newComment?.()"
        ><MessageSquareText
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :disabled="busy || (objectsReadOnly ?? readOnly) || !hasComment"
        :pressed="isCommentResolved"
        :label="commentResolveLabel"
        :text="commentResolveLabel"
        data-review-action="resolve-comment"
        @activate="actions.toggleCommentResolved?.()"
        ><CheckCircle2
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :disabled="busy || (objectsReadOnly ?? readOnly) || !canDeleteComments"
        :label="t('review.deleteComment')"
        :text="t('review.deleteComment')"
        data-review-action="delete-comment"
        @activate="actions.deleteCommentThread?.()"
        ><Trash2
      /></RibbonButton>
      <div class="review-toolbar__stack">
        <RibbonButton
          :disabled="busy || !hasComments"
          :label="t('review.previousComment')"
          :text="t('review.previousComment')"
          data-review-action="previous-comment"
          @activate="actions.previousComment?.()"
          ><ChevronUp
        /></RibbonButton>
        <RibbonButton
          :disabled="busy || !hasComments"
          :label="t('review.nextComment')"
          :text="t('review.nextComment')"
          data-review-action="next-comment"
          @activate="actions.nextComment?.()"
          ><ChevronDown
        /></RibbonButton>
      </div>
    </section>
    <section
      class="review-toolbar__group"
      role="group"
      data-ribbon-group="review-protection"
      :aria-label="t('review.groupProtection')"
    >
      <div class="review-toolbar__stack">
        <RibbonButton
          :disabled="!canLockCells"
          :pressed="lockedState"
          :label="t(lockedState === true ? 'review.unlockCells' : 'review.lockCells')"
          :text="t('review.lockCells')"
          data-review-action="lock-cells"
          @activate="actions.toggleCellsLock"
          ><LockKeyhole
        /></RibbonButton>
        <RibbonButton
          :disabled="busy"
          :label="t('review.editableRanges')"
          :text="t('review.editableRanges')"
          data-review-action="editable-ranges"
          @activate="actions.editableRanges"
          ><SquarePen
        /></RibbonButton>
      </div>
      <RibbonButton
        variant="tall"
        :disabled="busy"
        :pressed="readOnly"
        :label="protectionLabel"
        :text="protectionLabel"
        :aria-description="t('review.protectionHint')"
        data-review-action="toggle-protection"
        @activate="actions.toggleProtection"
        ><FileKey2 v-if="readOnly" /><FileLock2 v-else
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :disabled="busy"
        :pressed="structureProtected"
        :label="t(structureProtected ? 'review.unprotectWorkbook' : 'review.protectWorkbook')"
        :text="t(structureProtected ? 'review.unprotectWorkbook' : 'review.protectWorkbook')"
        data-review-action="protect-workbook"
        @activate="actions.toggleWorkbookProtection"
        ><BookLock
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :disabled="busy"
        :label="t('review.encryptDocument')"
        :text="t('review.encryptDocument')"
        data-review-action="encrypt-document"
        @activate="actions.encryptDocument"
        ><KeyRound
      /></RibbonButton>
    </section>
    <section
      v-if="actions.textReviewEnabled !== false"
      class="review-toolbar__group"
      role="group"
      data-ribbon-group="review-conversion"
      :aria-label="t('review.groupChineseConversion')"
    >
      <div class="review-toolbar__stack">
        <TextConversionMenu
          mode="to-traditional"
          :disabled="busy"
          @convert="actions.convertText('to-traditional', $event)"
        />
        <TextConversionMenu
          mode="to-simplified"
          :disabled="busy"
          @convert="actions.convertText('to-simplified', $event)"
        />
      </div>
    </section>
  </RibbonToolbar>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;

.review-toolbar {
  &__group {
    @include ribbon.columns;
  }

  &__stack {
    @include ribbon.stack;
  }
}
</style>
