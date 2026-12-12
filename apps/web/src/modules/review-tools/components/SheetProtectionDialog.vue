<script setup lang="ts">
import { reactive, ref, useId } from "vue";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Dialog as TDialog } from "tdesign-vue-next/es/dialog";
import { Form as TForm, FormItem as TFormItem } from "tdesign-vue-next/es/form";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { normalizeSheetProtection, type SheetProtection } from "@sheetcraft/core";
import { useAppI18n } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
const props = defineProps<{
  protected: boolean;
  configuration: SheetProtection;
  error: string;
}>();
const emit = defineEmits<{ close: []; save: [value: SheetProtection, password: string] }>();
const { t } = useAppI18n();
const passwordInputId = `sheet-protection-password-${useId()}`;
const confirmInputId = `sheet-protection-confirm-${useId()}`;
const password = ref(""),
  confirmation = ref(""),
  validationError = ref("");
const permissions = reactive({
  selectLockedCells: props.configuration.selectLockedCells !== false,
  selectUnlockedCells: props.configuration.selectUnlockedCells !== false,
  formatCells: Boolean(props.configuration.formatCells),
  formatRows: Boolean(props.configuration.formatRows),
  formatColumns: Boolean(props.configuration.formatColumns),
  insertColumns: Boolean(props.configuration.insertColumns),
  insertRows: Boolean(props.configuration.insertRows),
  insertHyperlinks: Boolean(props.configuration.insertHyperlinks),
  deleteColumns: Boolean(props.configuration.deleteColumns),
  deleteRows: Boolean(props.configuration.deleteRows),
  sort: Boolean(props.configuration.sort),
  autoFilter: Boolean(props.configuration.autoFilter),
  pivotTables: Boolean(props.configuration.pivotTables),
  editObjects: Boolean(props.configuration.editObjects),
});
function save(): void {
  if (!props.protected && password.value !== confirmation.value) {
    validationError.value = t("review.passwordMismatch");
    return;
  }
  const configuration = normalizeSheetProtection({
    ...props.configuration,
    ...permissions,
  } as SheetProtection)!;
  emit("save", props.protected ? props.configuration : configuration, password.value);
}
</script>
<template>
  <TDialog
    visible
    :header="t(protected ? 'review.unprotectSheet' : 'review.protectSheet')"
    :confirm-btn="t('review.confirm')"
    :cancel-btn="t('review.cancel')"
    :close-on-overlay-click="false"
    width="min(480px, calc(100vw - 32px))"
    placement="center"
    @confirm="save"
    @close="emit('close')"
  >
    <div class="sheet-protection">
      <TForm
        v-if="!protected || configuration.password"
        class="sheet-protection__form sheetcraft-form-grid"
        label-align="top"
      >
        <TFormItem
          :for="passwordInputId"
          :label="t(protected ? 'review.password' : 'review.optionalPassword')"
        >
          <TInput
            v-model="password"
            v-native-control="{
              attributes: {
                id: passwordInputId,
                name: passwordInputId,
                'aria-label': t(protected ? 'review.password' : 'review.optionalPassword'),
              },
            }"
            type="password"
            :placeholder="protected ? undefined : t('review.optionalPasswordPlaceholder')"
            autocomplete="new-password"
            :maxlength="255"
          />
        </TFormItem>
        <TFormItem
          v-if="!protected && password"
          :for="confirmInputId"
          :label="t('review.confirmPassword')"
        >
          <TInput
            v-model="confirmation"
            v-native-control="{
              attributes: {
                id: confirmInputId,
                name: confirmInputId,
                'aria-label': t('review.confirmPassword'),
              },
            }"
            type="password"
            autocomplete="new-password"
            :maxlength="255"
          />
        </TFormItem>
      </TForm>
      <p class="sheet-protection__hint">
        {{ t(protected ? "review.unprotectHint" : "review.sheetProtectionHint") }}
      </p>
      <div
        v-if="!protected"
        class="sheet-protection-options"
        role="group"
        :aria-label="t('review.allowedOperations')"
      >
        <TCheckbox v-model="permissions.selectLockedCells">{{
          t("review.selectLockedCells")
        }}</TCheckbox>
        <TCheckbox v-model="permissions.selectUnlockedCells">{{
          t("review.selectUnlockedCells")
        }}</TCheckbox>
        <TCheckbox v-model="permissions.formatCells">{{ t("review.allowFormatCells") }}</TCheckbox>
        <TCheckbox v-model="permissions.formatColumns">{{
          t("review.allowFormatColumns")
        }}</TCheckbox>
        <TCheckbox v-model="permissions.formatRows">{{ t("review.allowFormatRows") }}</TCheckbox>
        <TCheckbox v-model="permissions.insertColumns">{{
          t("review.allowInsertColumns")
        }}</TCheckbox>
        <TCheckbox v-model="permissions.insertRows">{{ t("review.allowInsertRows") }}</TCheckbox>
        <TCheckbox v-model="permissions.insertHyperlinks">{{
          t("review.allowInsertHyperlinks")
        }}</TCheckbox>
        <TCheckbox v-model="permissions.deleteColumns">{{
          t("review.allowDeleteColumns")
        }}</TCheckbox>
        <TCheckbox v-model="permissions.deleteRows">{{ t("review.allowDeleteRows") }}</TCheckbox>
        <TCheckbox v-model="permissions.sort">{{ t("review.allowSort") }}</TCheckbox>
        <TCheckbox v-model="permissions.autoFilter">{{ t("review.allowAutoFilter") }}</TCheckbox>
        <TCheckbox v-model="permissions.pivotTables">{{ t("review.allowPivotTables") }}</TCheckbox>
        <TCheckbox v-model="permissions.editObjects">{{ t("review.allowEditObjects") }}</TCheckbox>
      </div>
      <TAlert
        v-if="validationError || error"
        theme="error"
        :message="validationError || error"
        role="alert"
      />
    </div>
  </TDialog>
</template>
<style scoped lang="scss">
.sheet-protection {
  display: grid;
  gap: 10px;

  &__form {
    display: grid;
    gap: 10px;
  }

  &__hint,
  &__error {
    margin: 0;
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__hint {
    color: var(--sheetcraft-text-secondary);
  }

  &__error {
    color: var(--sheetcraft-status-error);
  }
}

.sheet-protection-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 14px;
  padding: 10px 12px;
  border-radius: var(--sheetcraft-radius-dialog-card);
  background: var(--sheetcraft-surface-dialog-card);
}
</style>
