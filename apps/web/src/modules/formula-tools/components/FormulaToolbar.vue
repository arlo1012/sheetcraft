<script setup lang="ts">
import {
  ArrowDownRight,
  ArrowDownToLine,
  ArrowUpRight,
  ArrowUpToLine,
  Banknote,
  Calculator,
  CalendarDays,
  CaseSensitive,
  ChartColumn,
  Code2,
  Database,
  Eraser,
  Eye,
  FunctionSquare,
  GitBranch,
  Hash,
  Info,
  Play,
  Plus,
  Radical,
  RotateCcw,
  Search,
  Sigma,
  Tags,
  TrendingUp,
  Wrench,
} from "lucide-vue-next";
import { computed, nextTick, ref, useId } from "vue";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import type { RadioValue } from "tdesign-vue-next/es/radio/type";
import { InputNumber as TInputNumber } from "tdesign-vue-next/es/input-number";
import type { InputNumberValue } from "tdesign-vue-next/es/input-number/type";
import type { DefinedNameLabelPosition } from "@sheetcraft/core/commands";
import type { WorkbookCalculationSettings } from "@sheetcraft/core/workbook";
import { useDismissibleFloatingPanel } from "../../../shared/floating/useDismissibleFloatingPanel";
import FloatingPanelSurface from "../../../shared/floating/FloatingPanelSurface.vue";
import { useAppI18n } from "../../../shared/i18n";
import { useFormulaAuditingMessages } from "../useFormulaAuditing";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import RibbonToolbar from "../../../shared/ribbon/RibbonToolbar.vue";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import RibbonMenuButton from "../../../shared/ribbon/RibbonMenuButton.vue";
import RibbonSplitButton from "../../../shared/ribbon/RibbonSplitButton.vue";
import FormulaCategoryMenu from "./FormulaCategoryMenu.vue";
import FormulaFunctionBrowser from "./FormulaFunctionBrowser.vue";

export interface FormulaToolbarActions {
  insertFunction(name: string): void;
  aggregate(name: "SUM" | "AVERAGE" | "COUNT" | "MAX" | "MIN"): void;
  openNames(): void;
  createNamesFromSelection(positions: DefinedNameLabelPosition[]): void;
  updateCalculationSettings(settings: WorkbookCalculationSettings): void;
  recalculate(): void;
  focusFormulaBar(): void;
  tracePrecedents?: () => void;
  traceDependents?: () => void;
  removeArrows?: () => void;
  toggleShowFormulas?: () => void;
  openEvaluateFormula?: () => void;
  toggleWatchWindow?: () => void;
}

const props = withDefaults(
  defineProps<{
    actions: FormulaToolbarActions;

    disabled?: boolean;
    editSessionId?: string;
    recentFunctions?: readonly string[];
    nameCreationEnabled?: boolean;
    calculationSettings?: WorkbookCalculationSettings;
    showFormulas?: boolean;
    hasAuditArrows?: boolean;
    watchWindowOpen?: boolean;
  }>(),
  {
    disabled: false,
    editSessionId: undefined,
    recentFunctions: () => [],
    nameCreationEnabled: false,
    calculationSettings: undefined,
    showFormulas: false,
    hasAuditArrows: undefined,
    watchWindowOpen: false,
  },
);

const { t } = useAppI18n();
const { tAuditing } = useFormulaAuditingMessages();
const sumSplitRef = ref<InstanceType<typeof RibbonSplitButton> | null>(null);
const sumTriggerRef = computed(() => sumSplitRef.value?.menuElement ?? null);
const sumPanelRef = ref<HTMLElement | null>(null);
const sumMenuRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const sumMenuOpen = ref(false);
const browserOpen = ref(false);
const nameQuickCreateRef = ref<InstanceType<typeof RibbonMenuButton> | null>(null);
const nameTriggerRef = computed(() => nameQuickCreateRef.value?.rootElement ?? null);
const namePanelSurfaceRef = ref<InstanceType<typeof FloatingPanelSurface> | null>(null);
const namePanelRef = computed(() => namePanelSurfaceRef.value?.rootElement ?? null);
const nameMenuOpen = ref(false);
const calculationSplitRef = ref<InstanceType<typeof RibbonSplitButton> | null>(null);
const calculationTriggerRef = computed(() => calculationSplitRef.value?.menuElement ?? null);
const calculationPanelSurfaceRef = ref<InstanceType<typeof FloatingPanelSurface> | null>(null);
const calculationPanelRef = computed(() => calculationPanelSurfaceRef.value?.rootElement ?? null);
const calculationMenuOpen = ref(false);
const baseId = useId().replaceAll(":", "");
const sumMenuId = `formula-sum-${baseId}`;
const nameMenuId = `formula-name-create-${baseId}`;
const calculationMenuId = `formula-calculation-${baseId}`;
const namePositions = ref<Record<DefinedNameLabelPosition, boolean>>({
  top: true,
  left: false,
  bottom: false,
  right: false,
});
const { floatingStyles } = useDismissibleFloatingPanel(sumTriggerRef, sumPanelRef, sumMenuOpen, {
  placement: "bottom-start",
  offset: 4,
  onDismiss: () => {
    sumMenuOpen.value = false;
  },
});
const { floatingStyles: nameMenuStyles } = useDismissibleFloatingPanel(
  nameTriggerRef,
  namePanelRef,
  nameMenuOpen,
  {
    placement: "bottom-start",
    offset: 4,
    onDismiss: () => {
      nameMenuOpen.value = false;
    },
  },
);
const { floatingStyles: calculationMenuStyles } = useDismissibleFloatingPanel(
  calculationTriggerRef,
  calculationPanelRef,
  calculationMenuOpen,
  {
    placement: "bottom-start",
    offset: 4,
    onDismiss: () => {
      calculationMenuOpen.value = false;
    },
  },
);
function toggleSumMenu(): void {
  if (!props.disabled) sumMenuOpen.value = !sumMenuOpen.value;
}
function chooseAggregate(name: "SUM" | "AVERAGE" | "COUNT" | "MAX" | "MIN"): void {
  sumMenuOpen.value = false;
  props.actions.aggregate(name);
}
function insertConditionalSum(): void {
  sumMenuOpen.value = false;
  props.actions.insertFunction("SUMIF");
}
function openFunctionBrowser(): void {
  sumMenuOpen.value = false;
  browserOpen.value = true;
}
function openSumMenuFromKeyboard(event: KeyboardEvent): void {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    sumMenuOpen.value = true;
    void nextTick(() => sumMenuRef.value?.focusFirstItem());
  }
}
function closeBrowser(): void {
  browserOpen.value = false;
  props.actions.focusFormulaBar();
}
function openNameMenu(): void {
  if (props.disabled || !props.nameCreationEnabled) return;
  if (!nameMenuOpen.value) {
    namePositions.value = {
      top: true,
      left: false,
      bottom: false,
      right: false,
    };
    nameMenuOpen.value = true;
  } else {
    nameMenuOpen.value = false;
  }
}
function createNamesFromSelection(): void {
  const positions = (
    Object.entries(namePositions.value) as Array<[DefinedNameLabelPosition, boolean]>
  )
    .filter(([, selected]) => selected)
    .map(([position]) => position);
  if (!positions.length) return;
  nameMenuOpen.value = false;
  props.actions.createNamesFromSelection(positions);
}
function toggleCalculationMenu(): void {
  if (!props.disabled && props.calculationSettings)
    calculationMenuOpen.value = !calculationMenuOpen.value;
}
function updateCalculationSettings(patch: Partial<WorkbookCalculationSettings>): void {
  if (!props.calculationSettings) return;
  props.actions.updateCalculationSettings({ ...props.calculationSettings, ...patch });
}
function updateNumericCalculationSetting(
  key: "maxIterations" | "maxChange",
  value: InputNumberValue,
): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return;
  if (key === "maxIterations" && (!Number.isInteger(value) || value > 10000)) return;
  updateCalculationSettings({ [key]: value });
}
function updateCalculationMode(value: RadioValue): void {
  if (value === "automatic" || value === "manual") updateCalculationSettings({ mode: value });
}
function insertFunction(name: string): void {
  props.actions.insertFunction(name);
  closeBrowser();
}
</script>

<template>
  <RibbonToolbar
    class="formula-toolbar"
    :label="t('formulaTools.toolbar')"
    :data-cell-edit-session="editSessionId"
  >
    <section
      class="formula-toolbar__group"
      data-ribbon-group="formula-sum"
      role="group"
      :aria-label="t('formulaTools.autoSum')"
    >
      <RibbonButton
        variant="tall"
        :label="t('formulaTools.insertFunction')"
        :text="t('formulaTools.insertCaption')"
        :disabled="disabled"
        @activate="browserOpen = true"
        ><FunctionSquare
      /></RibbonButton>
      <RibbonSplitButton
        ref="sumSplitRef"
        variant="tall"
        :label="t('formulaTools.autoSum')"
        :menu-label="t('formulaTools.autoSumMenu')"
        :text="t('formulaTools.sumCaption')"
        :disabled="disabled"
        :menu-disabled="disabled"
        :expanded="sumMenuOpen"
        :menu-id="sumMenuId"
        @activate="chooseAggregate('SUM')"
        @toggle-menu="toggleSumMenu"
        @menu-keydown="openSumMenuFromKeyboard"
        ><Sigma
      /></RibbonSplitButton>
      <Teleport to="body"
        ><div
          v-if="sumMenuOpen"
          :id="sumMenuId"
          ref="sumPanelRef"
          class="formula-toolbar__sum-menu"
          role="presentation"
          tabindex="-1"
          :style="floatingStyles"
          :data-cell-edit-session="editSessionId"
        >
          <MenuSurface ref="sumMenuRef" :label="t('formulaTools.autoSumMenu')">
            <MenuItem data-formula-aggregate="SUM" @select="chooseAggregate('SUM')">
              <template #icon><Sigma /></template>
              {{ t("formulaTools.sum") }}
            </MenuItem>
            <MenuItem data-formula-aggregate="AVERAGE" @select="chooseAggregate('AVERAGE')">
              <template #icon><TrendingUp /></template>
              {{ t("formulaTools.average") }}
            </MenuItem>
            <MenuItem data-formula-aggregate="COUNT" @select="chooseAggregate('COUNT')">
              <template #icon><Hash /></template>
              {{ t("formulaTools.count") }}
            </MenuItem>
            <MenuItem data-formula-aggregate="MAX" @select="chooseAggregate('MAX')">
              <template #icon><ArrowUpToLine /></template>
              {{ t("formulaTools.maximum") }}
            </MenuItem>
            <MenuItem data-formula-aggregate="MIN" @select="chooseAggregate('MIN')">
              <template #icon><ArrowDownToLine /></template>
              {{ t("formulaTools.minimum") }}
            </MenuItem>
            <MenuSeparator />
            <MenuItem data-formula-function="SUMIF" @select="insertConditionalSum">
              <template #icon><FunctionSquare /></template>
              {{ t("formulaTools.conditionalSum") }}
            </MenuItem>
            <MenuSeparator />
            <MenuItem @select="openFunctionBrowser">
              <template #icon><Calculator /></template>
              {{ t("formulaTools.otherFunctions") }}
            </MenuItem>
          </MenuSurface>
        </div></Teleport
      >
    </section>
    <section
      class="formula-toolbar__group"
      data-ribbon-group="formula-categories"
      role="group"
      :aria-label="t('formulaTools.categories')"
    >
      <FormulaCategoryMenu
        category="Financial"
        :disabled="disabled"
        :edit-session-id="editSessionId"
        @insert-function="actions.insertFunction"
      >
        <template #icon><Banknote /></template>
      </FormulaCategoryMenu>
      <div class="formula-toolbar__stack">
        <FormulaCategoryMenu
          category="Logical"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><GitBranch /></template>
        </FormulaCategoryMenu>
        <FormulaCategoryMenu
          category="Text"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><CaseSensitive /></template>
        </FormulaCategoryMenu>
      </div>
      <div class="formula-toolbar__stack">
        <FormulaCategoryMenu
          category="Date"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><CalendarDays /></template>
        </FormulaCategoryMenu>
        <FormulaCategoryMenu
          category="Lookup"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><Search /></template>
        </FormulaCategoryMenu>
      </div>
      <div class="formula-toolbar__stack">
        <FormulaCategoryMenu
          category="Math"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><Radical /></template>
        </FormulaCategoryMenu>
        <FormulaCategoryMenu
          category="Statistical"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><ChartColumn /></template>
        </FormulaCategoryMenu>
      </div>
      <div class="formula-toolbar__stack">
        <FormulaCategoryMenu
          category="Engineering"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><Wrench /></template>
        </FormulaCategoryMenu>
        <FormulaCategoryMenu
          category="Database"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><Database /></template>
        </FormulaCategoryMenu>
      </div>
      <div class="formula-toolbar__stack">
        <FormulaCategoryMenu
          category="Information"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><Info /></template>
        </FormulaCategoryMenu>
        <FormulaCategoryMenu
          category="Compatibility"
          variant="compact"
          :disabled="disabled"
          :edit-session-id="editSessionId"
          @insert-function="actions.insertFunction"
        >
          <template #icon><RotateCcw /></template>
        </FormulaCategoryMenu>
      </div>
    </section>
    <section
      class="formula-toolbar__group"
      data-ribbon-group="formula-actions"
      role="group"
      :aria-label="t('formulaTools.toolbar')"
    >
      <RibbonButton
        variant="tall"
        :label="t('formulaTools.nameManager')"
        :text="t('formulaTools.nameManager')"
        :disabled="disabled"
        @activate="actions.openNames"
        ><Tags
      /></RibbonButton>
      <RibbonMenuButton
        ref="nameQuickCreateRef"
        variant="tall"
        :label="t('formulaTools.quickCreateNames')"
        :text="t('formulaTools.quickCreateNames')"
        :disabled="disabled || !nameCreationEnabled"
        :expanded="nameMenuOpen"
        :menu-id="nameMenuId"
        popup-role="dialog"
        @activate="openNameMenu"
        ><Plus
      /></RibbonMenuButton>
      <Teleport to="body"
        ><FloatingPanelSurface
          v-if="nameMenuOpen"
          :id="nameMenuId"
          ref="namePanelSurfaceRef"
          class="formula-toolbar__name-menu"
          :label="t('formulaTools.createNamesFromSelection')"
          :style="nameMenuStyles"
          padding="tool"
          :data-cell-edit-session="editSessionId"
        >
          <p>{{ t("formulaTools.createNamesFromSelection") }}</p>
          <TCheckbox v-model="namePositions.top" data-formula-name-position="top">{{
            t("formulaTools.nameFromTopRow")
          }}</TCheckbox>
          <TCheckbox v-model="namePositions.left" data-formula-name-position="left">{{
            t("formulaTools.nameFromLeftColumn")
          }}</TCheckbox>
          <TCheckbox v-model="namePositions.bottom" data-formula-name-position="bottom">{{
            t("formulaTools.nameFromBottomRow")
          }}</TCheckbox>
          <TCheckbox v-model="namePositions.right" data-formula-name-position="right">{{
            t("formulaTools.nameFromRightColumn")
          }}</TCheckbox>
          <div class="formula-toolbar__name-menu-actions">
            <TButton variant="base" theme="default" @click="nameMenuOpen = false">{{
              t("formulaTools.cancel")
            }}</TButton>
            <TButton
              theme="primary"
              data-formula-name-confirm
              :disabled="!Object.values(namePositions).some(Boolean)"
              @click="createNamesFromSelection"
              >{{ t("formulaTools.createNamesFromSelection") }}</TButton
            >
          </div>
        </FloatingPanelSurface></Teleport
      >
      <RibbonSplitButton
        ref="calculationSplitRef"
        variant="tall"
        :label="t('formulaTools.recalculate')"
        :menu-label="t('formulaTools.calculationOptions')"
        :text="t('formulaTools.recalculate')"
        :disabled="disabled"
        :menu-disabled="disabled || !calculationSettings"
        :expanded="calculationMenuOpen"
        :menu-id="calculationMenuId"
        popup-role="dialog"
        @activate="actions.recalculate"
        @toggle-menu="toggleCalculationMenu"
        ><Calculator
      /></RibbonSplitButton>
      <Teleport to="body"
        ><FloatingPanelSurface
          v-if="calculationMenuOpen && calculationSettings"
          :id="calculationMenuId"
          ref="calculationPanelSurfaceRef"
          class="formula-toolbar__calculation-menu"
          :label="t('formulaTools.calculationOptions')"
          :style="calculationMenuStyles"
          padding="tool"
          :data-cell-edit-session="editSessionId"
        >
          <div
            class="formula-toolbar__calculation-mode"
            role="group"
            :aria-label="t('formulaTools.calculation')"
          >
            <span>{{ t("formulaTools.calculation") }}</span>
            <TRadioGroup
              :value="calculationSettings.mode"
              direction="vertical"
              @change="updateCalculationMode"
            >
              <TRadio value="automatic">{{ t("formulaTools.automaticCalculation") }}</TRadio>
              <TRadio value="manual">{{ t("formulaTools.manualCalculation") }}</TRadio>
            </TRadioGroup>
          </div>
          <TCheckbox
            :checked="calculationSettings.iterative"
            @change="updateCalculationSettings({ iterative: $event })"
            >{{ t("formulaTools.iterativeCalculation") }}</TCheckbox
          >
          <div
            class="formula-toolbar__number-field"
            role="group"
            :aria-label="t('formulaTools.maximumIterations')"
          >
            <span>{{ t("formulaTools.maximumIterations") }}</span>
            <TInputNumber
              class="sheetcraft-input-number--persistent-controls"
              theme="column"
              :value="calculationSettings.maxIterations"
              :min="1"
              :max="10000"
              :decimal-places="0"
              :allow-input-over-limit="false"
              :disabled="!calculationSettings.iterative"
              :input-props="{ name: 'maxIterations' }"
              @change="updateNumericCalculationSetting('maxIterations', $event)"
            />
          </div>
          <div
            class="formula-toolbar__number-field"
            role="group"
            :aria-label="t('formulaTools.maximumChange')"
          >
            <span>{{ t("formulaTools.maximumChange") }}</span>
            <TInputNumber
              class="sheetcraft-input-number--persistent-controls"
              theme="column"
              :value="calculationSettings.maxChange"
              :min="0.000000001"
              :step="0.001"
              :allow-input-over-limit="false"
              :disabled="!calculationSettings.iterative"
              :input-props="{ name: 'maxChange' }"
              @change="updateNumericCalculationSetting('maxChange', $event)"
            /></div></FloatingPanelSurface
      ></Teleport>
    </section>
    <section
      class="formula-toolbar__group"
      data-ribbon-group="formula-auditing"
      role="group"
      :aria-label="tAuditing('auditingGroup')"
    >
      <div class="formula-toolbar__stack">
        <RibbonButton
          variant="compact"
          :label="tAuditing('tracePrecedents')"
          :text="tAuditing('tracePrecedents')"
          :disabled="disabled || !actions.tracePrecedents"
          data-formula-audit="trace-precedents"
          @activate="actions.tracePrecedents?.()"
        >
          <ArrowUpRight />
        </RibbonButton>
        <RibbonButton
          variant="compact"
          :label="tAuditing('traceDependents')"
          :text="tAuditing('traceDependents')"
          :disabled="disabled || !actions.traceDependents"
          data-formula-audit="trace-dependents"
          @activate="actions.traceDependents?.()"
        >
          <ArrowDownRight />
        </RibbonButton>
      </div>
      <div class="formula-toolbar__stack">
        <RibbonButton
          variant="compact"
          :label="tAuditing('removeArrows')"
          :text="tAuditing('removeArrows')"
          :disabled="disabled || !actions.removeArrows || hasAuditArrows === false"
          data-formula-audit="remove-arrows"
          @activate="actions.removeArrows?.()"
        >
          <Eraser />
        </RibbonButton>
        <RibbonButton
          variant="compact"
          :label="tAuditing('showFormulasShortcut')"
          :text="tAuditing('showFormulas')"
          :pressed="showFormulas"
          :disabled="disabled || !actions.toggleShowFormulas"
          data-formula-audit="show-formulas"
          @activate="actions.toggleShowFormulas?.()"
        >
          <Code2 />
        </RibbonButton>
      </div>
      <RibbonButton
        variant="tall"
        :label="tAuditing('evaluateFormula')"
        :text="tAuditing('evaluateFormula')"
        :disabled="disabled || !actions.openEvaluateFormula"
        data-formula-audit="evaluate-formula"
        @activate="actions.openEvaluateFormula?.()"
      >
        <Play />
      </RibbonButton>
      <RibbonButton
        variant="tall"
        :label="tAuditing('watchWindow')"
        :text="tAuditing('watchWindow')"
        :pressed="watchWindowOpen"
        :disabled="disabled || !actions.toggleWatchWindow"
        data-formula-audit="watch-window"
        @activate="actions.toggleWatchWindow?.()"
      >
        <Eye />
      </RibbonButton>
    </section>
    <template #overlays>
      <FormulaFunctionBrowser
        :visible="browserOpen"
        :recent-functions="recentFunctions"
        :edit-session-id="editSessionId"
        @close="closeBrowser"
        @insert-function="insertFunction"
      />
    </template>
  </RibbonToolbar>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;
.formula-toolbar {
  &__group {
    @include ribbon.columns;
  }
  &__stack {
    @include ribbon.stack;
  }
  &__sum-menu {
    z-index: var(--sheetcraft-layer-menu);
  }
  &__name-menu,
  &__calculation-menu {
    color: var(--sheetcraft-text-primary);
    font-size: var(--sheetcraft-font-size-body-medium);
  }
  &__name-menu {
    display: grid;
    gap: 7px;
    min-width: 210px;
    p {
      margin: 0 0 2px;
      color: var(--sheetcraft-text-secondary);
      font-size: var(--sheetcraft-font-size-body-small);
    }
  }
  &__name-menu-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 4px;
  }
  &__calculation-menu {
    display: grid;
    gap: 10px;
    width: 280px;
  }
  &__calculation-mode {
    display: grid;
    gap: 8px;
    > span {
      color: var(--sheetcraft-text-secondary);
    }
  }
  &__number-field {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 120px;
    align-items: center;
    gap: 8px;
  }
}
</style>
