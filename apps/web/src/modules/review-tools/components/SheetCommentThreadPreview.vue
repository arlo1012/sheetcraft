<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { Check, MessageSquareText, Pencil, RotateCcw, Send, Trash2, X } from "lucide-vue-next";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Tag as TTag } from "tdesign-vue-next/es/tag";
import { Textarea as TTextarea } from "tdesign-vue-next/es/textarea";
import { getCellAddressLabel } from "@sheetcraft/core/coordinates";
import type { CellAddress, CellThreadedComment, WorkbookPerson } from "@sheetcraft/core/workbook";
import FloatingPanelSurface from "../../../shared/floating/FloatingPanelSurface.vue";
import { useAppI18n } from "../../../shared/i18n";

const props = withDefaults(
  defineProps<{
    address: CellAddress;
    comments: readonly CellThreadedComment[];
    persons?: readonly WorkbookPerson[];
    readOnly?: boolean;
    error?: string;
    autoFocus?: boolean;
    maxHeight?: number;
  }>(),
  {
    persons: () => [],
    readOnly: false,
    error: "",
    autoFocus: false,
    maxHeight: 420,
  },
);

const emit = defineEmits<{
  addComment: [text: string];
  reply: [text: string, parentId?: string];
  edit: [commentId: string, text: string];
  deleteComment: [commentId: string];
  deleteThread: [];
  toggleResolved: [resolved: boolean];
  close: [];
}>();

const { t, locale } = useAppI18n();
const rootRef = ref<HTMLElement | null>(null);
const newDraft = ref("");
const replyDraft = ref("");
const editingId = ref<string | null>(null);
const editDraft = ref("");

const cellLabel = computed(() => getCellAddressLabel(props.address));
const panelLabel = computed(() => `${t("review.commentThread")} · ${cellLabel.value}`);

const personNames = computed(() => {
  const map = new Map<string, string>();
  for (const person of props.persons) {
    map.set(person.id, person.displayName);
  }
  return map;
});

const rootComment = computed(
  () => props.comments.find((comment) => !comment.parentId) ?? props.comments[0],
);
const isResolved = computed(() => Boolean(rootComment.value?.done));

const orderedComments = computed(() => {
  if (!props.comments.length) return [];
  const root = rootComment.value;
  const replies = props.comments.filter((comment) => comment !== root);
  return root ? [root, ...replies] : [...props.comments];
});

function resolveAuthor(personId: string): string {
  return personNames.value.get(personId) ?? personId;
}

function formatTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  try {
    return new Intl.DateTimeFormat(locale.value || undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(parsed));
  } catch {
    return iso;
  }
}

function resetLocalEditors(): void {
  newDraft.value = "";
  replyDraft.value = "";
  editingId.value = null;
  editDraft.value = "";
}

watch(
  () => `${props.address.row}:${props.address.column}`,
  () => {
    resetLocalEditors();
  },
);

watch(
  () => props.autoFocus,
  (shouldFocus) => {
    if (!shouldFocus) return;
    void nextTick(() => {
      const textarea = rootRef.value?.querySelector("textarea");
      textarea?.focus();
    });
  },
  { immediate: true },
);

function submitNewComment(): void {
  if (props.readOnly || !newDraft.value.trim()) return;
  const text = newDraft.value;
  emit("addComment", text);
  newDraft.value = "";
}

function submitReply(): void {
  if (props.readOnly || !replyDraft.value.trim()) return;
  const text = replyDraft.value;
  emit("reply", text, rootComment.value?.id);
  replyDraft.value = "";
}

function startEdit(comment: CellThreadedComment): void {
  if (props.readOnly) return;
  editingId.value = comment.id;
  editDraft.value = comment.text;
}

function cancelEdit(): void {
  editingId.value = null;
  editDraft.value = "";
}

function saveEdit(commentId: string): void {
  if (props.readOnly || !editDraft.value.trim()) return;
  emit("edit", commentId, editDraft.value);
  editingId.value = null;
  editDraft.value = "";
}

function onComposerKeydown(event: KeyboardEvent, submit: () => void, cancel?: () => void): void {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    if (cancel) cancel();
    else emit("close");
    return;
  }
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    event.stopPropagation();
    submit();
  }
}

defineExpose({ rootRef });
</script>

<template>
  <FloatingPanelSurface
    role="dialog"
    :label="panelLabel"
    layer="popover"
    padding="compact"
    :scrollable="false"
    class="sheet-comment-thread-preview-surface"
  >
    <div
      ref="rootRef"
      class="sheet-comment-thread-preview"
      :class="{ 'is-resolved': isResolved }"
      :data-comment-address="cellLabel"
      :data-comment-resolved="isResolved ? 'true' : 'false'"
      :style="{ '--comment-thread-max-height': `${maxHeight}px` }"
      @pointerdown.stop
      @mousedown.stop
    >
      <div class="sheet-comment-thread-preview__accent" aria-hidden="true" />
      <header class="sheet-comment-thread-preview__header">
        <div class="sheet-comment-thread-preview__title">
          <MessageSquareText :size="15" class="sheet-comment-thread-preview__icon" />
          <span class="sheet-comment-thread-preview__address">{{ cellLabel }}</span>
          <TTag
            v-if="comments.length && isResolved"
            size="small"
            theme="success"
            variant="light"
            data-comment-badge="resolved"
          >
            {{ t("review.resolved") }}
          </TTag>
        </div>
        <div class="sheet-comment-thread-preview__header-actions">
          <TButton
            v-if="comments.length"
            size="small"
            variant="text"
            shape="square"
            :disabled="readOnly"
            :aria-label="t(isResolved ? 'review.reopenComment' : 'review.resolveComment')"
            :title="t(isResolved ? 'review.reopenComment' : 'review.resolveComment')"
            data-comment-action="toggle-resolve"
            @click="emit('toggleResolved', !isResolved)"
          >
            <template #icon>
              <RotateCcw v-if="isResolved" :size="14" />
              <Check v-else :size="14" />
            </template>
          </TButton>
          <TButton
            v-if="comments.length"
            size="small"
            variant="text"
            theme="danger"
            shape="square"
            :disabled="readOnly"
            :aria-label="t('review.deleteThread')"
            :title="t('review.deleteThread')"
            data-comment-action="delete-thread"
            @click="emit('deleteThread')"
          >
            <template #icon><Trash2 :size="14" /></template>
          </TButton>
          <TButton
            size="small"
            variant="text"
            shape="square"
            :aria-label="t('review.close')"
            :title="t('review.close')"
            data-comment-action="close"
            @click="emit('close')"
          >
            <template #icon><X :size="14" /></template>
          </TButton>
        </div>
      </header>

      <div v-if="orderedComments.length" class="sheet-comment-thread-preview__list">
        <article
          v-for="comment in orderedComments"
          :key="comment.id"
          class="sheet-comment-thread-preview__item"
          :class="{ 'is-reply': Boolean(comment.parentId) }"
          :data-comment-id="comment.id"
        >
          <div class="sheet-comment-thread-preview__meta">
            <div class="sheet-comment-thread-preview__author-group">
              <span class="sheet-comment-thread-preview__author">
                {{ resolveAuthor(comment.personId) }}
              </span>
              <time class="sheet-comment-thread-preview__time" :datetime="comment.createdAt">
                {{ formatTimestamp(comment.createdAt) }}
              </time>
            </div>
            <div
              v-if="!readOnly && editingId !== comment.id"
              class="sheet-comment-thread-preview__item-actions"
            >
              <TButton
                size="small"
                variant="text"
                shape="square"
                :aria-label="t('review.editComment')"
                :title="t('review.editComment')"
                data-comment-action="edit-comment"
                @click="startEdit(comment)"
              >
                <template #icon><Pencil :size="13" /></template>
              </TButton>
              <TButton
                v-if="comment.parentId"
                size="small"
                variant="text"
                theme="danger"
                shape="square"
                :aria-label="t('review.deleteComment')"
                :title="t('review.deleteComment')"
                data-comment-action="delete-comment"
                @click="emit('deleteComment', comment.id)"
              >
                <template #icon><Trash2 :size="13" /></template>
              </TButton>
            </div>
          </div>

          <div
            v-if="editingId === comment.id"
            class="sheet-comment-thread-preview__edit-box"
            @keydown="onComposerKeydown($event, () => saveEdit(comment.id), cancelEdit)"
          >
            <TTextarea
              v-model="editDraft"
              :autosize="{ minRows: 2, maxRows: 5 }"
              :disabled="readOnly"
              :aria-label="t('review.editComment')"
              data-comment-input="edit"
            />
            <div class="sheet-comment-thread-preview__composer-actions">
              <TButton
                size="small"
                variant="base"
                data-comment-action="cancel-edit"
                @click="cancelEdit"
              >
                {{ t("review.cancel") }}
              </TButton>
              <TButton
                size="small"
                theme="primary"
                variant="base"
                :disabled="!editDraft.trim()"
                data-comment-action="save-edit"
                @click="saveEdit(comment.id)"
              >
                {{ t("review.save") }}
              </TButton>
            </div>
          </div>
          <p v-else class="sheet-comment-thread-preview__text">{{ comment.text }}</p>
        </article>
      </div>

      <div
        v-if="orderedComments.length === 0"
        class="sheet-comment-thread-preview__composer"
        @keydown="onComposerKeydown($event, submitNewComment)"
      >
        <TTextarea
          v-model="newDraft"
          :placeholder="t('review.commentPlaceholder')"
          :autosize="{ minRows: 2, maxRows: 5 }"
          :disabled="readOnly"
          :aria-label="t('review.newComment')"
          data-comment-input="new"
        />
        <div class="sheet-comment-thread-preview__composer-actions">
          <TButton
            size="small"
            variant="base"
            data-comment-action="cancel-comment"
            @click="emit('close')"
          >
            {{ t("review.cancel") }}
          </TButton>
          <TButton
            size="small"
            theme="primary"
            variant="base"
            :disabled="readOnly || !newDraft.trim()"
            data-comment-action="submit-comment"
            @click="submitNewComment"
          >
            {{ t("review.submitComment") }}
          </TButton>
        </div>
      </div>

      <div
        v-else
        class="sheet-comment-thread-preview__composer"
        @keydown="onComposerKeydown($event, submitReply)"
      >
        <TTextarea
          v-model="replyDraft"
          :placeholder="t('review.replyPlaceholder')"
          :autosize="{ minRows: 1, maxRows: 4 }"
          :disabled="readOnly"
          :aria-label="t('review.replyComment')"
          data-comment-input="reply"
        />
        <div class="sheet-comment-thread-preview__composer-actions">
          <TButton
            size="small"
            theme="primary"
            variant="base"
            :disabled="readOnly || !replyDraft.trim()"
            data-comment-action="submit-reply"
            @click="submitReply"
          >
            <template #icon><Send :size="13" /></template>
            {{ t("review.replyComment") }}
          </TButton>
        </div>
      </div>

      <p v-if="error" class="sheet-comment-thread-preview__error" role="alert">{{ error }}</p>
    </div>
  </FloatingPanelSurface>
</template>

<style scoped lang="scss">
.sheet-comment-thread-preview-surface {
  width: 320px;
  max-width: calc(100vw - 24px);
}

.sheet-comment-thread-preview {
  display: flex;
  flex-direction: column;
  gap: var(--sheetcraft-space-3);
  max-height: var(--comment-thread-max-height, 420px);
  padding: var(--sheetcraft-space-2);
  color: var(--sheetcraft-text-primary);
  font-size: var(--sheetcraft-font-size-body-medium);
  line-height: var(--sheetcraft-line-height-body-medium);

  &__accent {
    height: 3px;
    border-radius: var(--sheetcraft-radius-round);
    background: var(--sheetcraft-formula-reference-3);
  }

  &.is-resolved &__accent {
    background: var(--sheetcraft-status-success);
  }

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sheetcraft-space-2);
    padding-bottom: var(--sheetcraft-space-2);
    border-bottom: 1px solid var(--sheetcraft-border-divider);
  }

  &__title {
    display: flex;
    align-items: center;
    gap: var(--sheetcraft-space-2);
    min-width: 0;
  }

  &__icon {
    flex-shrink: 0;
    color: var(--sheetcraft-formula-reference-3);
  }

  &.is-resolved &__icon {
    color: var(--sheetcraft-status-success);
  }

  &__address {
    font-size: var(--sheetcraft-font-size-title-small);
    font-weight: var(--sheetcraft-font-weight-semibold);
    line-height: var(--sheetcraft-line-height-title-small);
  }

  &__header-actions {
    display: flex;
    align-items: center;
    gap: var(--sheetcraft-space-1);
    flex-shrink: 0;
  }

  &__list {
    display: flex;
    flex-direction: column;
    gap: var(--sheetcraft-space-2);
    min-height: 0;
    overflow-y: auto;
    padding-right: var(--sheetcraft-space-1);
  }

  &__item {
    display: flex;
    flex-direction: column;
    gap: var(--sheetcraft-space-1);
    padding: var(--sheetcraft-space-3);
    border-radius: var(--sheetcraft-radius-floating-item);
    background: var(--sheetcraft-surface-secondary);

    &.is-reply {
      margin-left: var(--sheetcraft-space-4);
      border-left: 2px solid var(--sheetcraft-border-subtle);
    }
  }

  &__meta {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sheetcraft-space-2);
  }

  &__author-group {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  &__author {
    font-size: var(--sheetcraft-font-size-body-medium);
    font-weight: var(--sheetcraft-font-weight-semibold);
    line-height: var(--sheetcraft-line-height-body-medium);
    color: var(--sheetcraft-text-primary);
  }

  &__time {
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    color: var(--sheetcraft-text-muted);
  }

  &__item-actions {
    display: flex;
    align-items: center;
    gap: var(--sheetcraft-space-1);
    flex-shrink: 0;
  }

  &__text {
    margin: 0;
    color: var(--sheetcraft-text-primary);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  &__edit-box,
  &__composer {
    display: flex;
    flex-direction: column;
    gap: var(--sheetcraft-space-2);
  }

  &__composer {
    padding-top: var(--sheetcraft-space-2);
    border-top: 1px solid var(--sheetcraft-border-divider);
  }

  &__composer-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sheetcraft-space-2);
  }

  &__error {
    margin: 0;
    color: var(--sheetcraft-status-error);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }
}
</style>
