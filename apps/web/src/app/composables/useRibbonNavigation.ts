import { computed, inject, nextTick, provide, ref, useId, watch } from "vue";
import type { InjectionKey, Ref } from "vue";

export interface RibbonNavigationProps {
  hasTable?: boolean;
  hasImage?: boolean;
  hasShape?: boolean;
  hasShapeText?: boolean;
  shapeTextSessionId?: number;
  shapeContextKey?: string;
  beforeShapeContextChange?: () => boolean;
  hasEquation?: boolean;
  hasChart?: boolean;
  hasSlicer?: boolean;
  hasSparkline?: boolean;
  pivotId?: string;
}

type RibbonStandardCategory = "home" | "insert" | "page" | "formulas" | "data" | "review" | "view";
type RibbonContextCategory =
  | "image"
  | "shape"
  | "shape-text"
  | "equation"
  | "chart"
  | "slicer"
  | "sparkline"
  | "pivot-analysis"
  | "pivot-design"
  | "table"
  | "proofreading";
export type RibbonCategory = RibbonStandardCategory | RibbonContextCategory;

interface RibbonTabNavigation {
  tabId: string;
  activeCategory: Readonly<Ref<RibbonCategory>>;
  isTabVisible: (category: RibbonCategory) => boolean;
  selectTab: (category: RibbonCategory) => void;
}

const ribbonTabNavigationKey: InjectionKey<RibbonTabNavigation> = Symbol("ribbon-tab-navigation");

function isShapeCategory(category: RibbonCategory): boolean {
  return category === "shape" || category === "shape-text";
}

export function useRibbonTabNavigation(): RibbonTabNavigation {
  const navigation = inject(ribbonTabNavigationKey);
  if (!navigation) throw new Error("RibbonTab requires useRibbonNavigation in an ancestor");
  return navigation;
}

export function useRibbonNavigation(
  props: RibbonNavigationProps,
  tabList: Readonly<Ref<HTMLElement | null>>,
) {
  const tabId = useId();
  const activeCategory = ref<RibbonCategory>("home");
  let standardCategory: RibbonStandardCategory = "home";

  const hasFloatingObject = computed(() =>
    Boolean(
      props.hasImage || props.hasShape || props.hasEquation || props.hasChart || props.hasSlicer,
    ),
  );
  function isTabVisible(category: RibbonCategory): boolean {
    switch (category) {
      case "image":
        return Boolean(props.hasImage);
      case "shape":
        return Boolean(props.hasShape);
      case "shape-text":
        return Boolean(props.hasShape && props.hasShapeText);
      case "equation":
        return Boolean(props.hasEquation);
      case "chart":
        return Boolean(props.hasChart);
      case "slicer":
        return Boolean(props.hasSlicer);
      case "sparkline":
        return Boolean(props.hasSparkline && !hasFloatingObject.value);
      case "pivot-analysis":
      case "pivot-design":
        return Boolean(props.pivotId && !hasFloatingObject.value);
      case "table":
        return Boolean(props.hasTable && !hasFloatingObject.value);
      case "proofreading":
        return activeCategory.value === "proofreading";
      default:
        return true;
    }
  }

  function activateCategory(category: RibbonCategory) {
    switch (category) {
      case "home":
      case "insert":
      case "page":
      case "formulas":
      case "data":
      case "review":
      case "view":
        standardCategory = category;
    }
    activeCategory.value = category;
  }

  watch(
    () => ({
      hasImage: props.hasImage,
      hasShape: props.hasShape,
      hasShapeText: props.hasShapeText,
      hasEquation: props.hasEquation,
      hasChart: props.hasChart,
      hasSlicer: props.hasSlicer,
      hasSparkline: props.hasSparkline,
      hasTable: props.hasTable,
      pivotId: props.pivotId,
      shapeTextSessionId: props.shapeTextSessionId,
      shapeContextKey: props.shapeContextKey,
    }),
    (context, previous) => {
      let nextCategory: RibbonCategory | undefined;
      if (previous) {
        if (context.hasImage && !previous.hasImage) nextCategory = "image";
        if (context.hasEquation && !previous.hasEquation) nextCategory = "equation";
        if (context.hasChart && !previous.hasChart) nextCategory = "chart";
        if (context.hasSlicer && !previous.hasSlicer) nextCategory = "slicer";
        if (context.hasSparkline !== previous.hasSparkline && isTabVisible("sparkline")) {
          nextCategory = "sparkline";
        }
        if (context.pivotId !== previous.pivotId && isTabVisible("pivot-analysis")) {
          nextCategory = "pivot-analysis";
        }
      }

      if (context.hasShape && !context.hasEquation && !context.hasChart && !context.hasSlicer) {
        const newShape = !previous?.hasShape;
        if (
          context.hasShapeText &&
          context.shapeTextSessionId !== undefined &&
          (newShape ||
            !previous?.hasShapeText ||
            context.shapeTextSessionId !== previous?.shapeTextSessionId)
        ) {
          nextCategory = "shape-text";
        } else if (newShape || context.shapeContextKey !== previous?.shapeContextKey) {
          nextCategory = "shape";
        }
      }

      if (nextCategory) {
        activateCategory(nextCategory);
        return;
      }

      const category = activeCategory.value;
      if (!isTabVisible(category)) {
        activateCategory(
          context.hasShape && (category === "shape-text" || category === "equation")
            ? "shape"
            : standardCategory,
        );
      }
    },
    { immediate: true },
  );

  function focusCategory(category: RibbonCategory) {
    void nextTick(() => {
      if (activeCategory.value !== category) return;
      tabList.value
        ?.querySelector<HTMLButtonElement>(`[data-ribbon-category="${category}"]`)
        ?.focus();
    });
  }

  function selectTab(category: RibbonCategory) {
    if (isShapeCategory(category) && props.beforeShapeContextChange?.() === false) return;
    activateCategory(category);
  }

  function onCategoryKeydown(event: KeyboardEvent) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    if (!tabList.value) return;

    const tabs = Array.from(
      tabList.value.querySelectorAll<HTMLButtonElement>('button[role="tab"][data-ribbon-category]'),
    );
    const currentIndex = tabs.findIndex(
      (tab) => tab.dataset.ribbonCategory === activeCategory.value,
    );
    const direction = event.key === "ArrowRight" ? 1 : -1;
    let nextIndex = (currentIndex + direction + tabs.length) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;

    const category = tabs[nextIndex]?.dataset.ribbonCategory as RibbonCategory | undefined;
    if (!category) return;
    event.preventDefault();
    if (isShapeCategory(activeCategory.value) && props.beforeShapeContextChange?.() === false)
      return;
    activateCategory(category);
    focusCategory(category);
  }

  function openProofreading() {
    activateCategory("proofreading");
    focusCategory("proofreading");
  }

  function closeProofreading() {
    activateCategory("review");
    focusCategory("review");
  }

  function openDataTools() {
    activateCategory("data");
  }

  provide(ribbonTabNavigationKey, { tabId, activeCategory, isTabVisible, selectTab });

  return {
    tabId,
    activeCategory,
    openProofreading,
    closeProofreading,
    openDataTools,
    onCategoryKeydown,
  };
}
