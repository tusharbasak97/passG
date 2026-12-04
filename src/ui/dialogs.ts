/**
 * Native `<dialog>` top-layer lifecycle, light-dismiss fallback, and exit animation helper.
 */

let supportsDisplayTransition: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.("transition-behavior", "allow-discrete") || !document.body) {
    return false;
  }
  const probe = document.createElement("div");
  probe.style.setProperty("transition", "display 1s allow-discrete", "important");
  probe.style.display = "block";
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = "none";
  supportsDisplayTransition = getComputedStyle(probe).display === "block";
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.("overlay", "auto") && canTransitionDisplay());
}

/** Smoothly close a top-layer `<dialog>` across Chromium, Firefox, and Safari. */
export async function closeModalDialog(
  dialog: HTMLDialogElement,
  returnValue?: string
): Promise<void> {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute("data-closing", "");
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise<void>((r) => window.setTimeout(r, 350)),
      ]);
    }
    if (!dialog.hasAttribute("data-closing")) return;
    dialog.removeAttribute("data-closing");
  }
  dialog.close(returnValue);
}

/** Attach light-dismiss fallback (when `closedby` is unsupported) & animated `cancel` handling. */
export function wireModalDialog(dialog: HTMLDialogElement): void {
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    void closeModalDialog(dialog, "cancel");
  });

  if (!("closedBy" in HTMLDialogElement.prototype) && dialog.getAttribute("closedby") === "any") {
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e)) {
        void closeModalDialog(dialog, "cancel");
      }
      pressedOutside = false;
    });
  }
}

/** Open a promise-based native confirmation modal dialog. */
export function showConfirmDialog(message: string): Promise<boolean> {
  const dialog = document.getElementById("confirmDialog") as HTMLDialogElement | null;
  const msgEl = document.getElementById("confirmDialogMessage");
  if (!dialog || !msgEl) {
    return Promise.resolve(window.confirm(message));
  }

  msgEl.textContent = message;
  dialog.returnValue = "";

  const { promise, resolve } = Promise.withResolvers<boolean>();

  const onClose = () => {
    const accepted = dialog.returnValue === "confirm";
    dialog.returnValue = "";
    resolve(accepted);
  };

  dialog.addEventListener("close", onClose, { once: true });
  dialog.showModal();
  return promise;
}
