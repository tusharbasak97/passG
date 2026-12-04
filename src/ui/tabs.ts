/**
 * WAI-ARIA Tablist Controller:
 * - Single-row roving tabindex (`ArrowLeft`, `ArrowRight`, `Home`, `End`)
 * - Syncs `aria-selected` and `hidden="until-found"` panels
 * - Supports native browser find-in-page (`beforematch`) auto-switching
 */

export type AppModeId =
  | "password"
  | "passphrase"
  | "pronounceable"
  | "secrets"
  | "username"
  | "audit";

export interface TabsController {
  selectTab: (mode: AppModeId, options?: { focusTab?: boolean; animate?: boolean }) => void;
  getActiveMode: () => AppModeId;
}

export function initModeTabs(
  tablistEl: HTMLElement,
  initialMode: AppModeId,
  onModeChange: (mode: AppModeId) => void
): TabsController {
  const tabs = Array.from(
    tablistEl.querySelectorAll<HTMLButtonElement>('[role="tab"]')
  );
  const panels = new Map<AppModeId, HTMLElement>();

  for (const tab of tabs) {
    const mode = tab.dataset.mode as AppModeId | undefined;
    if (!mode) continue;
    const panel = document.getElementById(`panel-${mode}`);
    if (panel) {
      panels.set(mode, panel);
      panel.addEventListener("beforematch", () => {
        selectTab(mode, { focusTab: false, animate: false });
      });
    }
  }

  let activeMode: AppModeId = panels.has(initialMode) ? initialMode : "password";

  const commitSelection = (mode: AppModeId, focusTab: boolean) => {
    activeMode = mode;

    for (const tab of tabs) {
      const isSelected = tab.dataset.mode === mode;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
      if (isSelected) {
        tab.scrollIntoView({ block: "nearest", inline: "nearest" });
        if (focusTab) tab.focus();
      }
    }

    for (const [panelMode, panel] of panels) {
      if (panelMode === mode) {
        panel.removeAttribute("hidden");
      } else {
        // Keep find-in-page searchable where supported
        panel.setAttribute("hidden", "until-found");
      }
    }
  };

  const selectTab = (
    mode: AppModeId,
    options: { focusTab?: boolean; animate?: boolean } = {}
  ) => {
    if (!panels.has(mode)) return;
    const { focusTab = false, animate = true } = options;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    if (
      animate &&
      !reduced &&
      mode !== activeMode &&
      typeof document.startViewTransition === "function"
    ) {
      const transition = document.startViewTransition(() => {
        commitSelection(mode, focusTab);
        onModeChange(mode);
      });
      transition.finished.catch(() => {});
      transition.ready.catch(() => {});
      transition.updateCallbackDone.catch(() => {});
    } else {
      commitSelection(mode, focusTab);
      onModeChange(mode);
    }
  };

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      const mode = tab.dataset.mode as AppModeId | undefined;
      if (mode) selectTab(mode, { focusTab: false });
    });

    tab.addEventListener("keydown", (e) => {
      const idx = tabs.indexOf(tab);
      if (idx === -1) return;

      let targetIdx: number | null = null;
      if (e.key === "ArrowRight") targetIdx = (idx + 1) % tabs.length;
      else if (e.key === "ArrowLeft") targetIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") targetIdx = 0;
      else if (e.key === "End") targetIdx = tabs.length - 1;

      if (targetIdx !== null) {
        e.preventDefault();
        const nextMode = tabs[targetIdx].dataset.mode as AppModeId | undefined;
        if (nextMode) selectTab(nextMode, { focusTab: true });
      }
    });
  }

  commitSelection(activeMode, false);

  return {
    selectTab,
    getActiveMode: () => activeMode,
  };
}
