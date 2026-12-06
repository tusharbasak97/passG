/**
 * UI feedback utilities: accessible live announcements (desktop + mobile),
 * native Popover API stackable toasts, clipboard copy + auto-clear countdown.
 */

let lastAnnouncement = "";
let clipboardClearTimer: number | null = null;
let clipboardTickInterval: number | null = null;

/** Announce a status message in the single `#liveStatus` live region (works across all viewports). */
export function announce(message: string): void {
  const liveStatusEl = document.getElementById("liveStatus");
  if (!liveStatusEl || !message) return;

  // VoiceOver deduplication: append non-breaking space when repeating identical text
  let nextMsg = message;
  if (nextMsg === lastAnnouncement) {
    nextMsg += "\u00a0";
  }
  lastAnnouncement = nextMsg;

  liveStatusEl.textContent = "";
  requestAnimationFrame(() => {
    liveStatusEl.textContent = nextMsg;
  });
}

function getToastRegion(): HTMLElement {
  let region = document.getElementById("toastRegion");
  if (!region) {
    region = document.createElement("div");
    region.id = "toastRegion";
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", "Notifications");
    region.className = "toast-region";
    if (supportsPopover()) {
      region.setAttribute("popover", "manual");
    }
    document.body.appendChild(region);
  }
  return region;
}

function supportsPopover(): boolean {
  return (
    typeof HTMLElement !== "undefined" &&
    Object.hasOwn(HTMLElement.prototype, "popover")
  );
}

/** Display a non-intrusive dismissible toast notification across all viewport sizes. */
export function flashToast(
  msg: string,
  variant: "info" | "success" | "warning" | "error" = "info",
  durationMs = 2400
): void {
  const region = getToastRegion();
  const usePopover = supportsPopover();

  const toast = document.createElement("div");
  toast.className = `toast-item toast-${variant}`;

  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = msg;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.textContent = "×";

  toast.append(text, closeBtn);
  region.appendChild(toast);

  if (usePopover && !region.matches(":popover-open")) {
    try {
      region.showPopover();
    } catch {
      // Fallback inline render inside region
    }
  }

  const dismiss = () => {
    if (!toast.isConnected) return;
    toast.classList.add("is-closing");
    window.setTimeout(() => {
      toast.remove();
      if (usePopover && region.childElementCount === 0 && region.matches(":popover-open")) {
        try {
          region.hidePopover();
        } catch {
          // Ignore if already hidden
        }
      }
    }, 180);
  };

  let timerId = window.setTimeout(dismiss, durationMs);

  // Pause auto-dismiss while keyboard focus or pointer hover is on the toast
  toast.addEventListener("focusin", () => window.clearTimeout(timerId));
  toast.addEventListener("pointerenter", () => window.clearTimeout(timerId));
  toast.addEventListener("focusout", () => {
    timerId = window.setTimeout(dismiss, durationMs);
  });
  toast.addEventListener("pointerleave", () => {
    timerId = window.setTimeout(dismiss, durationMs);
  });
  closeBtn.addEventListener("click", () => {
    window.clearTimeout(timerId);
    dismiss();
  });

  if (usePopover) {
    try {
      toast.showPopover();
    } catch {
      // Fallback inline render inside region
    }
  }
}

export interface CopyOptions {
  autoClearSeconds?: number;
  onTick?: (secondsLeft: number | null) => void;
  label?: string;
}

export function cancelClipboardAutoClear(
  onTick?: (secondsLeft: number | null) => void
): void {
  if (clipboardClearTimer !== null) {
    window.clearTimeout(clipboardClearTimer);
    clipboardClearTimer = null;
  }
  if (clipboardTickInterval !== null) {
    window.clearInterval(clipboardTickInterval);
    clipboardTickInterval = null;
  }
  onTick?.(null);
}

/** Copy text to clipboard with optional haptic pulse, toast, live region, and auto-clear countdown. */
export async function copyToClipboard(
  text: string,
  options: CopyOptions = {}
): Promise<boolean> {
  if (!text) return false;
  const { autoClearSeconds = 0, onTick, label = "Copied to clipboard" } = options;

  try {
    await navigator.clipboard.writeText(text);
    if ("vibrate" in navigator) {
      try {
        navigator.vibrate(10);
      } catch {
        // Ignore haptic failure
      }
    }
    const message = autoClearSeconds > 0 ? `${label} · clears in ${autoClearSeconds}s` : label;
    flashToast(message, "success");
    announce(message);

    cancelClipboardAutoClear(onTick);
    if (autoClearSeconds > 0) {
      let remaining = autoClearSeconds;
      onTick?.(remaining);
      clipboardTickInterval = window.setInterval(() => {
        remaining -= 1;
        if (remaining > 0) {
          onTick?.(remaining);
        }
      }, 1000);
      clipboardClearTimer = window.setTimeout(async () => {
        cancelClipboardAutoClear(onTick);
        try {
          await navigator.clipboard.writeText("");
          flashToast("Clipboard cleared automatically", "info");
          announce("Clipboard cleared automatically");
        } catch {
          // Browsers may block clipboard writes without a user gesture or focus.
          flashToast("Couldn't clear clipboard automatically — clear it manually", "warning", 6000);
          announce("Clipboard was not cleared automatically. Clear it manually.");
        }
      }, autoClearSeconds * 1000);
    }

    return true;
  } catch {
    flashToast("Clipboard access blocked by browser", "error");
    announce("Copy failed");
    return false;
  }
}
