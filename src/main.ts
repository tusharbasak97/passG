import "./styles/index.css";

import { randInt } from "./crypto/random";
import { type EntropyReport } from "./crypto/entropy";
import { HistoryVault, VAULT_STORAGE_KEY, type CredentialType, type VaultTTL } from "./crypto/vault";
import {
  DEFAULT_PASSWORD_OPTIONS,
  PASSWORD_LENGTH_SETTINGS,
  generatePassword,
  getPasswordOptionPoolSize,
  loadEmojis,
  type PasswordOptions,
} from "./generators/password";
import {
  DEFAULT_PASSPHRASE_OPTIONS,
  generatePassphrase,
  loadWordlist,
  type PassphraseCasing,
  type PassphraseOptions,
  type PassphraseSeparator,
  type WordlistId,
} from "./generators/passphrase";
import {
  DEFAULT_PRONOUNCEABLE_OPTIONS,
  generatePronounceable,
  type PronounceableOptions,
} from "./generators/pronounceable";
import {
  DEFAULT_SECRET_OPTIONS,
  generateSecret,
  type SecretKind,
  type SecretOptions,
} from "./generators/secrets";
import {
  DEFAULT_USERNAME_OPTIONS,
  generateUsername,
  type PlatformPreset,
  type UsernameOptions,
  type UsernameStyle,
} from "./generators/username";
import { auditPasswordOffline, checkHibpPwned } from "./generators/audit";
import { formatBatchExport, generateBatch, type BatchItem, type ExportFormat } from "./generators/batch";
import { segmentOutputTokens, toNatoPhonetic } from "./utils/phonetic";
import { buildQrSvgElement, formatWifiQrPayload, type WifiSecurityType } from "./utils/qr";
import { sanitizeExcludedSymbols } from "./utils/sanitizer";
import { clamp, getJSONArray, getJSONObject, getString, setJSON, setString } from "./utils/storage";
import { announce, cancelClipboardAutoClear, copyToClipboard, flashToast } from "./utils/ui";
import { closeModalDialog, showConfirmDialog, wireModalDialog } from "./ui/dialogs";
import { initModeTabs, type AppModeId } from "./ui/tabs";
import { applyTheme, loadSavedTheme, type ThemeId } from "./ui/theme";

const STORAGE_KEYS = {
  activeMode: "passg_active_mode_v2",
  privateMode: "passg_private_mode_v1",
  passwordOpts: "passg_password_opts_v2",
  lenBasic: "passg_len_basic_v2",
  lenAdvanced: "passg_len_advanced_v2",
  passphraseOpts: "passg_passphrase_opts_v2",
  pronounceOpts: "passg_pronounce_opts_v2",
  secretOpts: "passg_secret_opts_v2",
  usernameOpts: "passg_username_opts_v2",
  autoClear: "passg_autoclear_v2",
} as const;

function loadPasswordLengthForMode(mode: "basic" | "advanced"): number {
  const cfg = PASSWORD_LENGTH_SETTINGS[mode];
  const key = mode === "advanced" ? STORAGE_KEYS.lenAdvanced : STORAGE_KEYS.lenBasic;
  const parsed = Number.parseInt(getString(key, String(cfg.default)), 10);
  return clamp(Number.isFinite(parsed) ? parsed : cfg.default, cfg.min, cfg.max);
}

function savePasswordLengthForMode(mode: "basic" | "advanced", length: number): number {
  const cfg = PASSWORD_LENGTH_SETTINGS[mode];
  const clamped = clamp(length, cfg.min, cfg.max);
  const key = mode === "advanced" ? STORAGE_KEYS.lenAdvanced : STORAGE_KEYS.lenBasic;
  setString(key, String(clamped));
  return clamped;
}

interface HistorySnapshot {
  mode: CredentialType;
  value: string;
  report: EntropyReport | null;
}

const vault = new HistoryVault();
let activeMode: AppModeId = "password";
let isPrivateMode = false;
let currentOutput = "";
let currentReport: EntropyReport | null = null;
const undoStack: HistorySnapshot[] = [];
const MAX_UNDO = 30;
let currentOutputCommitted = false;
let currentOutputMode: CredentialType | null = null;
let generationSeq = 0;

let pwdOptions: PasswordOptions = getJSONObject(STORAGE_KEYS.passwordOpts, DEFAULT_PASSWORD_OPTIONS);
pwdOptions.length = loadPasswordLengthForMode(pwdOptions.mode);
let phraseOptions: PassphraseOptions = getJSONObject(STORAGE_KEYS.passphraseOpts, DEFAULT_PASSPHRASE_OPTIONS);
let pronOptions: PronounceableOptions = getJSONObject(STORAGE_KEYS.pronounceOpts, DEFAULT_PRONOUNCEABLE_OPTIONS);
let secretOptions: SecretOptions = getJSONObject(STORAGE_KEYS.secretOpts, DEFAULT_SECRET_OPTIONS);
let userOptions: UsernameOptions = {
  ...DEFAULT_USERNAME_OPTIONS,
  ...getJSONObject(STORAGE_KEYS.usernameOpts, DEFAULT_USERNAME_OPTIONS),
};
if (!Array.isArray(userOptions.styles) || userOptions.styles.length === 0) {
  userOptions.styles = ["random"];
}

let currentBatchItems: BatchItem[] = [];
let currentBatchCount = 5;
let qrMode: "secret" | "wifi" = "secret";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

function getAutoClearSeconds(): number {
  const check = byId<HTMLInputElement>("autoClearCheck");
  return check.checked ? 30 : 0;
}

function updateClipboardCountdown(secondsLeft: number | null): void {
  const el = byId("clipboardCountdown");
  if (secondsLeft === null || secondsLeft <= 0) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.classList.remove("hidden");
  el.textContent = `Clears in ${secondsLeft}s`;
}

function renderSyntaxOutput(value: string): void {
  const outputEl = byId("passwordOutput");
  const tokens = segmentOutputTokens(value);
  const nodes = tokens.map((tok) => {
    const span = document.createElement("span");
    span.className = `tok-${tok.kind}`;
    span.textContent = tok.char;
    return span;
  });
  outputEl.replaceChildren(...nodes);
}

function renderStrengthReport(report: EntropyReport | null): void {
  const strengthBox = byId("strengthBox");
  if (!report) {
    strengthBox.classList.add("hidden");
    return;
  }
  strengthBox.classList.remove("hidden");

  const pct = Math.min(100, Math.max(2, Math.round((report.entropy / 150) * 100)));
  const hue =
    report.entropy >= 150
      ? 155
      : report.entropy >= 100
        ? 210
        : report.entropy >= 60
          ? 282
          : report.entropy >= 45
            ? 70
            : 25;

  const fill = document.querySelector<HTMLElement>("#strengthMeter .meter-fill");
  if (fill) {
    fill.style.setProperty("--meter-pct", `${pct}%`);
    fill.style.setProperty("--meter-hue", String(hue));
  }

  byId("strengthText").textContent = `Entropy: ${report.entropy} bits — ${report.label}`;
  byId("crackOnline").textContent = report.crackTimes.onlineThrottled;
  byId("crackSlow").textContent = report.crackTimes.offlineSlowHash;
  byId("crackGpu").textContent = report.crackTimes.offlineGpuCluster;
}

function renderPhoneticDrawer(): void {
  const drawer = byId("phoneticDrawer");
  if (drawer.classList.contains("hidden")) return;
  const words = toNatoPhonetic(currentOutput);
  drawer.textContent = words.length ? words.join(" • ") : "No active credential.";
}

function updateUndoButtons(): void {
  const disabled = !undoStack.some((snap) => snap.mode === activeMode);
  byId<HTMLButtonElement>("undoBtn").disabled = disabled;
  byId<HTMLButtonElement>("mobileUndoBtn").disabled = disabled;
}

function pushUndoSnapshot(): void {
  if (!currentOutput || !currentOutputCommitted || !currentOutputMode) return;
  undoStack.unshift({
    mode: currentOutputMode,
    value: currentOutput,
    report: currentReport,
  });
  if (undoStack.length > MAX_UNDO) undoStack.pop();
  updateUndoButtons();
}

function applyOutputDisplay(
  value: string,
  report: EntropyReport | null,
  mode: CredentialType | null
): void {
  currentOutput = value;
  currentOutputMode = mode;
  currentReport = report;
  renderSyntaxOutput(value);
  renderStrengthReport(report);
  renderPhoneticDrawer();
}

function updatePoolSummary(): void {
  const poolSize = getPasswordOptionPoolSize(pwdOptions);
  byId("pwdPoolSummary").textContent =
    `Pool: ${poolSize} chars · Mode: ${pwdOptions.mode === "advanced" ? "Universal" : "Basic"} (with replacement)`;
}

function syncPasswordUi(): void {
  const bounds = PASSWORD_LENGTH_SETTINGS[pwdOptions.mode];
  const activeLen = clamp(pwdOptions.length, bounds.min, bounds.max);
  pwdOptions.length = activeLen;

  const slider = byId<HTMLInputElement>("pwdLength");
  slider.min = String(bounds.min);
  slider.max = String(bounds.max);
  slider.value = String(activeLen);
  byId("pwdLengthVal").textContent = String(activeLen);

  document.querySelectorAll<HTMLButtonElement>("[data-pwd-preset]").forEach((btn, idx) => {
    const preset = bounds.presets[idx];
    if (preset !== undefined) {
      btn.dataset.pwdPreset = String(preset);
      btn.textContent = String(preset);
      btn.setAttribute("aria-pressed", String(preset === activeLen));
    }
  });

  byId<HTMLInputElement>("pwdAdvancedToggle").checked = pwdOptions.mode === "advanced";
  byId<HTMLInputElement>("pwdLookalikeToggle").checked = pwdOptions.excludeLookalikes;
  byId("openAdvancedOptionsBtn").classList.toggle("hidden", pwdOptions.mode !== "advanced");
  updatePoolSummary();
}

function syncAdvancedDialogForm(): void {
  const form = byId<HTMLFormElement>("advancedOptionsForm");
  form.querySelectorAll<HTMLInputElement>("input[data-adv-option]").forEach((input) => {
    const key = input.dataset.advOption as keyof PasswordOptions | undefined;
    if (key && typeof pwdOptions[key] === "boolean") {
      input.checked = Boolean(pwdOptions[key]);
    }
  });
  byId<HTMLInputElement>("advancedExcludeSymbols").value = pwdOptions.excludeSymbols || "";
}

function syncSecretsUi(): void {
  const kind = secretOptions.kind;
  byId<HTMLSelectElement>("secretKindSelect").value = kind;
  byId<HTMLSelectElement>("secretBitsSelect").value = String(secretOptions.bitStrength);
  byId<HTMLInputElement>("secretPrefixInput").value = secretOptions.apiPrefix;
  byId<HTMLInputElement>("secretPinLength").value = String(secretOptions.pinLength);
  byId("secretPinLengthVal").textContent = String(secretOptions.pinLength);
  byId<HTMLSelectElement>("secretRecoveryCount").value = String(secretOptions.recoveryCount);

  byId("secretBitsGroup").classList.toggle(
    "hidden",
    !["api-key", "hex", "base64url"].includes(kind)
  );
  byId("secretPrefixGroup").classList.toggle("hidden", kind !== "api-key");
  byId("secretPinGroup").classList.toggle("hidden", kind !== "pin");
  byId("secretRecoveryGroup").classList.toggle("hidden", kind !== "recovery-grid");
}

function syncUsernameUi(): void {
  document.querySelectorAll<HTMLInputElement>("input[data-username-style]").forEach((input) => {
    input.checked = userOptions.styles.includes(input.value as UsernameStyle);
  });
  byId<HTMLSelectElement>("usernamePlatformSelect").value = userOptions.platform;
  byId<HTMLInputElement>("usernameKeyword").value = userOptions.keyword;
  byId<HTMLInputElement>("usernamePatternInput").value = userOptions.pattern;
  byId("usernamePatternGroup").classList.toggle(
    "hidden",
    !userOptions.styles.includes("custom")
  );
}

function renderVaultStatus(): void {
  const badge = byId("vaultStatusBadge");
  const clearBtn = byId<HTMLButtonElement>("clearHistoryBtn");
  const lockBtn = byId("vaultLockBtn");

  clearBtn.disabled = isPrivateMode;

  if (isPrivateMode) {
    badge.textContent = "Private Session";
    lockBtn.classList.add("hidden");
  } else if (vault.getTTL() === "session") {
    badge.textContent = "Session RAM Only";
    lockBtn.classList.add("hidden");
  } else if (vault.isUnlocked()) {
    badge.textContent = `AES-256-GCM · ${vault.getTTL()}`;
    lockBtn.classList.remove("hidden");
  } else if (vault.hasPersistedVault()) {
    badge.textContent = `Vault Locked · ${vault.getTTL()}`;
    lockBtn.classList.add("hidden");
  } else {
    badge.textContent = `Session RAM Only`;
    lockBtn.classList.add("hidden");
  }
}

function renderHistory(): void {
  renderVaultStatus();
  const list = byId("historyList");

  if (isPrivateMode) {
    const li = document.createElement("li");
    li.className = "history-empty";
    li.textContent = "Private session enabled — new items are not added to history.";
    list.replaceChildren(li);
    return;
  }

  if (vault.hasPersistedVault() && !vault.isUnlocked() && vault.getTTL() !== "session") {
    const li = document.createElement("li");
    li.className = "history-empty";
    const msg = document.createElement("span");
    msg.textContent = "Encrypted history is locked. ";
    const unlockBtn = document.createElement("button");
    unlockBtn.type = "button";
    unlockBtn.className = "btn sm";
    unlockBtn.textContent = "Unlock with PIN";
    unlockBtn.addEventListener("click", () => openVaultDialog());
    li.append(msg, unlockBtn);
    list.replaceChildren(li);
    return;
  }

  const entries = vault.getEntries();
  if (entries.length === 0) {
    const li = document.createElement("li");
    li.className = "history-empty";
    li.textContent = "No items generated yet.";
    list.replaceChildren(li);
    return;
  }

  const rows = entries.map((entry) => {
    const li = document.createElement("li");
    li.className = "history-item";

    const left = document.createElement("div");
    left.className = "history-left";

    const val = document.createElement("div");
    val.className = "history-value";
    val.textContent = entry.value.replace(/\n/g, " · ");

    const meta = document.createElement("div");
    meta.className = "history-meta";

    const badge = document.createElement("span");
    badge.className = "badge-type";
    badge.textContent = entry.type;
    meta.appendChild(badge);

    if (entry.entropy !== undefined) {
      const ent = document.createElement("span");
      ent.textContent = `${entry.entropy} bits`;
      meta.appendChild(ent);
    }

    const time = document.createElement("time");
    const date = new Date(entry.ts);
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    meta.appendChild(time);

    left.append(val, meta);

    const cpBtn = document.createElement("button");
    cpBtn.type = "button";
    cpBtn.className = "btn sm";
    cpBtn.setAttribute("aria-label", `Copy ${entry.type} to clipboard`);
    cpBtn.textContent = "Copy";
    cpBtn.addEventListener("click", () => {
      void copyToClipboard(entry.value, {
        autoClearSeconds: getAutoClearSeconds(),
        onTick: updateClipboardCountdown,
      });
    });

    li.append(left, cpBtn);
    return li;
  });

  list.replaceChildren(...rows);
}

async function generateOneForMode(mode: CredentialType): Promise<{
  value: string;
  report: EntropyReport | null;
}> {
  switch (mode) {
    case "password": {
      const res = generatePassword(pwdOptions);
      return { value: res.value, report: res.report };
    }
    case "passphrase": {
      const res = await generatePassphrase(phraseOptions);
      return { value: res.value, report: res.report };
    }
    case "pronounceable": {
      const res = generatePronounceable(pronOptions);
      return { value: res.value, report: res.report };
    }
    case "secrets": {
      const res = generateSecret(secretOptions);
      return { value: res.value, report: res.report };
    }
    case "username": {
      const value = generateUsername(userOptions);
      return { value, report: null };
    }
  }
}

async function doGenerate(recordHistory = true): Promise<void> {
  if (activeMode === "audit") return;

  const mode = activeMode as CredentialType;
  const seq = ++generationSeq;
  const { value, report } = await generateOneForMode(mode);
  // Drop results superseded by a newer request or a tab switch (async passphrase loads).
  if (seq !== generationSeq || activeMode !== mode) return;
  pushUndoSnapshot();
  applyOutputDisplay(value, report, mode);
  currentOutputCommitted = recordHistory;

  if (recordHistory && !isPrivateMode) {
    await vault.addEntry(mode, value, report?.entropy);
    renderHistory();
  }
}

function handleUndo(): void {
  const idx = undoStack.findIndex((snap) => snap.mode === activeMode);
  if (idx === -1) return;
  const [prev] = undoStack.splice(idx, 1);
  generationSeq++;
  updateUndoButtons();
  applyOutputDisplay(prev.value, prev.report, prev.mode);
  currentOutputCommitted = true;
  flashToast("Restored previous output", "info");
  announce("Restored previous output");
}

function renderAuditView(): void {
  const input = byId<HTMLInputElement>("auditInput").value;
  const res = auditPasswordOffline(input);

  const pct = Math.min(100, Math.max(input ? 4 : 0, res.score));
  const hue =
    res.report.entropy >= 100 ? 155 : res.report.entropy >= 60 ? 282 : res.report.entropy >= 45 ? 70 : 25;

  const fill = byId("auditMeterFill");
  fill.style.setProperty("--meter-pct", `${pct}%`);
  fill.style.setProperty("--meter-hue", String(hue));

  byId("auditStrengthText").textContent =
    `Score: ${res.score}/100 · ${res.report.entropy} bits (${res.report.label})`;
  byId("auditCrackOnline").textContent = res.report.crackTimes.onlineThrottled;
  byId("auditCrackSlow").textContent = res.report.crackTimes.offlineSlowHash;
  byId("auditCrackGpu").textContent = res.report.crackTimes.offlineGpuCluster;

  const list = byId("auditFindings");
  const items = res.findings.map((finding) => {
    const li = document.createElement("li");
    li.className = `finding-item finding-${finding.severity}`;
    const tag = document.createElement("strong");
    tag.textContent =
      finding.severity === "critical"
        ? "RISK:"
        : finding.severity === "warning"
          ? "NOTE:"
          : "PASS:";
    const msg = document.createElement("span");
    msg.textContent = finding.message;
    li.append(tag, msg);
    return li;
  });
  list.replaceChildren(...items);
  const hibpEl = byId("hibpStatus");
  hibpEl.className = "muted";
  hibpEl.textContent =
    "Opt-in live v3 query: sends solely the first 5 SHA-1 hex chars to api.pwnedpasswords.com.";
}

function renderQrDialog(): void {
  const mount = byId("qrMount");
  const preview = byId("qrPayloadPreview");
  const wifiFields = byId("qrWifiFields");
  byId("qrModeSecretBtn").setAttribute("aria-pressed", String(qrMode === "secret"));
  byId("qrModeWifiBtn").setAttribute("aria-pressed", String(qrMode === "wifi"));
  wifiFields.classList.toggle("hidden", qrMode !== "wifi");

  let payload = currentOutput || "PassG";
  if (qrMode === "wifi") {
    const ssid = byId<HTMLInputElement>("qrWifiSsid").value || "PassG-Network";
    const sec = byId<HTMLSelectElement>("qrWifiSec").value as WifiSecurityType;
    const hidden = byId<HTMLInputElement>("qrWifiHidden").checked;
    payload = formatWifiQrPayload(ssid, currentOutput, sec, hidden);
  }

  const svg = buildQrSvgElement(payload);
  mount.replaceChildren(svg);
  preview.textContent = qrMode === "wifi" ? payload : `Length: ${payload.length} chars`;
}

function openVaultDialog(): void {
  const dialog = byId<HTMLDialogElement>("vaultDialog");
  byId<HTMLSelectElement>("vaultTtlSelect").value = vault.getTTL();
  byId<HTMLInputElement>("vaultPinInput").value = "";
  const errEl = byId("vaultDialogError");
  errEl.classList.add("hidden");
  errEl.textContent = "";
  renderVaultStatus();
  dialog.showModal();
}

async function renderBatchDialog(): Promise<void> {
  const mode: CredentialType =
    activeMode === "audit" ? "password" : (activeMode as CredentialType);
  currentBatchItems = await generateBatch(currentBatchCount, () => generateOneForMode(mode));

  const list = byId("batchList");
  const rows = currentBatchItems.map((item, idx) => {
    const li = document.createElement("li");
    li.className = "history-item";
    const left = document.createElement("div");
    left.className = "history-left";
    const val = document.createElement("div");
    val.className = "history-value";
    val.textContent = `${idx + 1}. ${item.value.replace(/\n/g, " · ")}`;
    left.appendChild(val);

    const cp = document.createElement("button");
    cp.type = "button";
    cp.className = "btn sm";
    cp.textContent = "Copy";
    cp.addEventListener("click", () => {
      void copyToClipboard(item.value, {
        autoClearSeconds: getAutoClearSeconds(),
        onTick: updateClipboardCountdown,
      });
    });
    li.append(left, cp);
    return li;
  });
  list.replaceChildren(...rows);
}

function updateBatchCountPressed(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-batch-count]").forEach((b) => {
    b.setAttribute("aria-pressed", String(Number(b.dataset.batchCount) === currentBatchCount));
  });
}

async function triggerPanicWipe(): Promise<void> {
  const confirmed = await showConfirmDialog(
    "Panic Wipe clears the encrypted vault, in-memory history, active display, undo buffer, and attempts to clear your clipboard, in every open PassG tab. Continue?"
  );
  if (!confirmed) return;

  panicChannel?.postMessage("panic-wipe");
  wipeSessionState();
  cancelClipboardAutoClear(updateClipboardCountdown);
  try {
    await navigator.clipboard.writeText("");
  } catch {
    // Ignore clipboard failure if permission absent
  }
  flashToast("Panic wipe complete", "warning");
  announce("Panic wipe complete");
}

/** Other open PassG tabs wipe their in-memory state when any tab runs Panic Wipe. */
const panicChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("passg-panic") : null;

/** `remote`: another tab already removed storage; only forget this tab's copy so a newer vault survives. */
function wipeSessionState(remote = false): void {
  if (remote) vault.forgetInMemory();
  else vault.panicWipe();
  undoStack.length = 0;
  updateUndoButtons();
  currentOutput = "";
  currentOutputMode = null;
  currentReport = null;
  byId("passwordOutput").replaceChildren();
  byId("phoneticDrawer").classList.add("hidden");
  byId("phoneticBtn").setAttribute("aria-expanded", "false");
  currentOutputCommitted = false;
  generationSeq++;
  currentBatchItems = [];
  byId("batchList").replaceChildren();
  byId("qrMount").replaceChildren();
  byId("qrPayloadPreview").textContent = "";
  for (const id of ["auditInput", "batchExportPassphrase", "vaultPinInput", "qrWifiSsid"]) {
    byId<HTMLInputElement>(id).value = "";
  }
  renderAuditView();
  renderStrengthReport(null);
  renderHistory();
}

function setPrivateMode(next: boolean, notify = true): void {
  isPrivateMode = next;
  setString(STORAGE_KEYS.privateMode, next ? "1" : "0");
  const sw = byId("privateSwitch");
  sw.setAttribute("aria-checked", String(next));
  byId("privateSwitchState").textContent = next ? "On" : "Off";
  renderHistory();
  if (notify) {
    const msg = next
      ? "Private session enabled. History paused."
      : "Private session disabled.";
    flashToast(msg, "info");
    announce(msg);
  }
}

function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => {
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          worker?.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              flashToast("PassG updated for offline use", "info");
            }
          });
        });
      })
      .catch(() => {
        // Ignore registration errors in restricted contexts
      });
  });
}

async function init(): Promise<void> {
  // 1. Apply saved theme & dynamic year immediately
  applyTheme(loadSavedTheme(), false);
  const yearEl = document.getElementById("current-year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  // 2. Wire native <dialog> top-layer behaviors
  [
    "advancedOptionsDialog",
    "confirmDialog",
    "qrDialog",
    "vaultDialog",
    "batchDialog",
  ].forEach((id) => wireModalDialog(byId<HTMLDialogElement>(id)));

  // 3. Determine initial mode (URL ?type= shortcut takes precedence)
  const params = new URLSearchParams(window.location.search);
  const paramType = params.get("type") as AppModeId | null;
  const validModes: AppModeId[] = [
    "password",
    "passphrase",
    "pronounceable",
    "secrets",
    "username",
    "audit",
  ];
  const savedMode = getString(STORAGE_KEYS.activeMode, "password") as AppModeId;
  activeMode =
    paramType && validModes.includes(paramType)
      ? paramType
      : validModes.includes(savedMode)
        ? savedMode
        : "password";

  // 4. Sync controls from saved state
  syncPasswordUi();
  syncAdvancedDialogForm();
  byId<HTMLInputElement>("wordCount").value = String(phraseOptions.wordCount);
  byId("wordCountVal").textContent = String(phraseOptions.wordCount);
  byId<HTMLSelectElement>("wordlistSelect").value = phraseOptions.wordlist;
  byId<HTMLSelectElement>("separatorSelect").value = phraseOptions.separator;
  byId<HTMLSelectElement>("casingSelect").value = phraseOptions.casing;

  byId<HTMLInputElement>("syllableCount").value = String(pronOptions.syllableCount);
  byId("syllableCountVal").textContent = String(pronOptions.syllableCount);
  byId<HTMLSelectElement>("pronSepSelect").value = pronOptions.separator;
  byId<HTMLInputElement>("pronDigitsCheck").checked = pronOptions.includeDigits;
  byId<HTMLInputElement>("pronSymbolCheck").checked = pronOptions.includeSymbol;
  byId<HTMLInputElement>("pronCapCheck").checked = pronOptions.capitalize;

  syncSecretsUi();
  syncUsernameUi();
  byId<HTMLInputElement>("autoClearCheck").checked = getString(STORAGE_KEYS.autoClear, "0") === "1";

  setPrivateMode(getString(STORAGE_KEYS.privateMode, "0") === "1", false);

  // 5. Initialize WAI-ARIA tabs
  initModeTabs(byId("modeTablist"), activeMode, (mode) => {
    activeMode = mode;
    setString(STORAGE_KEYS.activeMode, mode);
    updateUndoButtons();
    const isAudit = mode === "audit";
    byId("sharedOutputArea").classList.toggle("hidden", isAudit);
    byId("mobileStickyBar").classList.toggle("hidden", isAudit);
    if (!isAudit) {
      void doGenerate(true);
    } else {
      renderAuditView();
    }
  });

  byId("sharedOutputArea").classList.toggle("hidden", activeMode === "audit");
  byId("mobileStickyBar").classList.toggle("hidden", activeMode === "audit");

  // 6. Event listeners
  panicChannel?.addEventListener("message", (e) => {
    if (e.data !== "panic-wipe") return;
    cancelClipboardAutoClear(updateClipboardCountdown);
    wipeSessionState(true);
    flashToast("Panic wipe ran in another tab", "warning");
    announce("Panic wipe ran in another tab");
  });

  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== VAULT_STORAGE_KEY) return;
    void vault.syncFromStorage().then((result) => {
      if (result === "wiped") flashToast("Vault was wiped in another tab", "warning");
      if (result === "locked") flashToast("Vault changed in another tab — unlock again", "warning");
      renderHistory();
    });
  });

  byId("privateSwitch").addEventListener("click", () => {
    setPrivateMode(!isPrivateMode, true);
  });

  byId<HTMLSelectElement>("themeSelect").addEventListener("change", (e) => {
    applyTheme((e.target as HTMLSelectElement).value as ThemeId, true);
  });

  // Password controls
  byId<HTMLInputElement>("pwdLength").addEventListener("input", (e) => {
    const val = savePasswordLengthForMode(
      pwdOptions.mode,
      Number((e.target as HTMLInputElement).value)
    );
    pwdOptions = { ...pwdOptions, length: val };
    setJSON(STORAGE_KEYS.passwordOpts, pwdOptions);
    syncPasswordUi();
    void doGenerate(false);
  });
  byId<HTMLInputElement>("pwdLength").addEventListener("change", () => {
    void doGenerate(true);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-pwd-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = savePasswordLengthForMode(
        pwdOptions.mode,
        Number(btn.dataset.pwdPreset) || PASSWORD_LENGTH_SETTINGS[pwdOptions.mode].default
      );
      pwdOptions = { ...pwdOptions, length: val };
      setJSON(STORAGE_KEYS.passwordOpts, pwdOptions);
      syncPasswordUi();
      void doGenerate(true);
    });
  });

  byId<HTMLInputElement>("pwdAdvancedToggle").addEventListener("change", (e) => {
    const nextMode = (e.target as HTMLInputElement).checked ? "advanced" : "basic";
    pwdOptions = {
      ...pwdOptions,
      mode: nextMode,
      length: loadPasswordLengthForMode(nextMode),
    };
    setJSON(STORAGE_KEYS.passwordOpts, pwdOptions);
    syncPasswordUi();
    void doGenerate(true);
  });

  byId<HTMLInputElement>("pwdLookalikeToggle").addEventListener("change", (e) => {
    pwdOptions = {
      ...pwdOptions,
      excludeLookalikes: (e.target as HTMLInputElement).checked,
    };
    setJSON(STORAGE_KEYS.passwordOpts, pwdOptions);
    syncPasswordUi();
    void doGenerate(true);
  });

  const advDialog = byId<HTMLDialogElement>("advancedOptionsDialog");
  byId("openAdvancedOptionsBtn").addEventListener("click", () => {
    syncAdvancedDialogForm();
    advDialog.showModal();
  });
  byId("advCloseBtn").addEventListener("click", () => void closeModalDialog(advDialog));
  byId("advCancelBtn").addEventListener("click", () => void closeModalDialog(advDialog));
  byId<HTMLInputElement>("advancedExcludeSymbols").addEventListener("input", (e) => {
    const input = e.target as HTMLInputElement;
    const clean = sanitizeExcludedSymbols(input.value);
    if (clean !== input.value) {
      input.value = clean;
      flashToast("Only symbols are allowed", "warning");
    }
  });
  byId("advApplyBtn").addEventListener("click", () => {
    const next = { ...pwdOptions };
    byId<HTMLFormElement>("advancedOptionsForm")
      .querySelectorAll<HTMLInputElement>("input[data-adv-option]")
      .forEach((input) => {
        const key = input.dataset.advOption as
          | "lowercase"
          | "uppercase"
          | "numbers"
          | "symbols"
          | "extendedSymbols"
          | "nonLatin"
          | "emoji";
        next[key] = input.checked;
      });
    next.excludeSymbols = sanitizeExcludedSymbols(
      byId<HTMLInputElement>("advancedExcludeSymbols").value
    );
    if (
      !next.lowercase &&
      !next.uppercase &&
      !next.numbers &&
      !next.symbols &&
      !next.extendedSymbols &&
      !next.nonLatin &&
      !next.emoji
    ) {
      flashToast("At least one character set must stay enabled; restored defaults.", "warning");
      next.lowercase = true;
      next.uppercase = true;
      next.numbers = true;
    }
    pwdOptions = next;
    setJSON(STORAGE_KEYS.passwordOpts, pwdOptions);
    syncPasswordUi();
    void closeModalDialog(advDialog);
    if (pwdOptions.mode === "advanced") void doGenerate(true);
  });

  // Passphrase controls
  byId<HTMLInputElement>("wordCount").addEventListener("input", (e) => {
    const wc = clamp(Number((e.target as HTMLInputElement).value), 3, 10);
    phraseOptions = { ...phraseOptions, wordCount: wc };
    byId("wordCountVal").textContent = String(wc);
    setJSON(STORAGE_KEYS.passphraseOpts, phraseOptions);
    void doGenerate(false);
  });
  byId<HTMLInputElement>("wordCount").addEventListener("change", () => void doGenerate(true));
  byId<HTMLSelectElement>("wordlistSelect").addEventListener("change", (e) => {
    phraseOptions = { ...phraseOptions, wordlist: (e.target as HTMLSelectElement).value as WordlistId };
    setJSON(STORAGE_KEYS.passphraseOpts, phraseOptions);
    void doGenerate(true);
  });
  byId<HTMLSelectElement>("separatorSelect").addEventListener("change", (e) => {
    phraseOptions = {
      ...phraseOptions,
      separator: (e.target as HTMLSelectElement).value as PassphraseSeparator,
    };
    setJSON(STORAGE_KEYS.passphraseOpts, phraseOptions);
    void doGenerate(true);
  });
  byId<HTMLSelectElement>("casingSelect").addEventListener("change", (e) => {
    phraseOptions = { ...phraseOptions, casing: (e.target as HTMLSelectElement).value as PassphraseCasing };
    setJSON(STORAGE_KEYS.passphraseOpts, phraseOptions);
    void doGenerate(true);
  });

  // Pronounceable controls
  byId<HTMLInputElement>("syllableCount").addEventListener("input", (e) => {
    const sc = clamp(Number((e.target as HTMLInputElement).value), 3, 8);
    pronOptions = { ...pronOptions, syllableCount: sc };
    byId("syllableCountVal").textContent = String(sc);
    setJSON(STORAGE_KEYS.pronounceOpts, pronOptions);
    void doGenerate(false);
  });
  byId<HTMLInputElement>("syllableCount").addEventListener("change", () => void doGenerate(true));
  byId<HTMLSelectElement>("pronSepSelect").addEventListener("change", (e) => {
    pronOptions = {
      ...pronOptions,
      separator: (e.target as HTMLSelectElement).value as PronounceableOptions["separator"],
    };
    setJSON(STORAGE_KEYS.pronounceOpts, pronOptions);
    void doGenerate(true);
  });
  ["pronDigitsCheck", "pronSymbolCheck", "pronCapCheck"].forEach((id) => {
    byId<HTMLInputElement>(id).addEventListener("change", () => {
      pronOptions = {
        ...pronOptions,
        includeDigits: byId<HTMLInputElement>("pronDigitsCheck").checked,
        includeSymbol: byId<HTMLInputElement>("pronSymbolCheck").checked,
        capitalize: byId<HTMLInputElement>("pronCapCheck").checked,
      };
      setJSON(STORAGE_KEYS.pronounceOpts, pronOptions);
      void doGenerate(true);
    });
  });

  // Secrets controls
  byId<HTMLSelectElement>("secretKindSelect").addEventListener("change", (e) => {
    secretOptions = { ...secretOptions, kind: (e.target as HTMLSelectElement).value as SecretKind };
    setJSON(STORAGE_KEYS.secretOpts, secretOptions);
    syncSecretsUi();
    void doGenerate(true);
  });
  byId<HTMLSelectElement>("secretBitsSelect").addEventListener("change", (e) => {
    secretOptions = {
      ...secretOptions,
      bitStrength: Number((e.target as HTMLSelectElement).value) as 128 | 256 | 512,
    };
    setJSON(STORAGE_KEYS.secretOpts, secretOptions);
    void doGenerate(true);
  });
  byId<HTMLInputElement>("secretPrefixInput").addEventListener("input", (e) => {
    secretOptions = { ...secretOptions, apiPrefix: (e.target as HTMLInputElement).value };
    setJSON(STORAGE_KEYS.secretOpts, secretOptions);
  });
  byId<HTMLInputElement>("secretPrefixInput").addEventListener("change", () => void doGenerate(true));
  byId<HTMLInputElement>("secretPinLength").addEventListener("input", (e) => {
    const len = clamp(Number((e.target as HTMLInputElement).value), 4, 12);
    secretOptions = { ...secretOptions, pinLength: len };
    byId("secretPinLengthVal").textContent = String(len);
    setJSON(STORAGE_KEYS.secretOpts, secretOptions);
    void doGenerate(false);
  });
  byId<HTMLInputElement>("secretPinLength").addEventListener("change", () => void doGenerate(true));
  byId<HTMLSelectElement>("secretRecoveryCount").addEventListener("change", (e) => {
    secretOptions = {
      ...secretOptions,
      recoveryCount: Number((e.target as HTMLSelectElement).value) === 10 ? 10 : 8,
    };
    setJSON(STORAGE_KEYS.secretOpts, secretOptions);
    void doGenerate(true);
  });

  // Username controls
  const styleInputs = Array.from(
    document.querySelectorAll<HTMLInputElement>("input[data-username-style]")
  );
  styleInputs.forEach((input) => {
    input.addEventListener("change", () => {
      const checked = styleInputs
        .filter((i) => i.checked)
        .map((i) => i.value as UsernameStyle);
      if (checked.length === 0) {
        input.checked = true;
        return;
      }
      userOptions = { ...userOptions, styles: checked };
      setJSON(STORAGE_KEYS.usernameOpts, userOptions);
      syncUsernameUi();
      void doGenerate(true);
    });
  });
  byId<HTMLSelectElement>("usernamePlatformSelect").addEventListener("change", (e) => {
    userOptions = {
      ...userOptions,
      platform: (e.target as HTMLSelectElement).value as PlatformPreset,
    };
    setJSON(STORAGE_KEYS.usernameOpts, userOptions);
    void doGenerate(true);
  });
  byId<HTMLInputElement>("usernameKeyword").addEventListener("input", (e) => {
    userOptions = { ...userOptions, keyword: (e.target as HTMLInputElement).value };
    setJSON(STORAGE_KEYS.usernameOpts, userOptions);
  });
  byId<HTMLInputElement>("usernamePatternInput").addEventListener("input", (e) => {
    userOptions = { ...userOptions, pattern: (e.target as HTMLInputElement).value };
    setJSON(STORAGE_KEYS.usernameOpts, userOptions);
  });
  byId("usernameKeyword").addEventListener("change", () => void doGenerate(true));
  byId("usernamePatternInput").addEventListener("change", () => void doGenerate(true));

  // Shared Action Buttons & Mobile Sticky Bar
  byId("generateBtn").addEventListener("click", () => void doGenerate(true));
  byId("mobileGenerateBtn").addEventListener("click", () => void doGenerate(true));

  const handleCopy = () => {
    void copyToClipboard(currentOutput, {
      autoClearSeconds: getAutoClearSeconds(),
      onTick: updateClipboardCountdown,
    });
  };
  byId("copyBtn").addEventListener("click", handleCopy);
  byId("mobileCopyBtn").addEventListener("click", handleCopy);
  byId("undoBtn").addEventListener("click", handleUndo);
  byId("mobileUndoBtn").addEventListener("click", handleUndo);

  byId<HTMLInputElement>("autoClearCheck").addEventListener("change", (e) => {
    setString(STORAGE_KEYS.autoClear, (e.target as HTMLInputElement).checked ? "1" : "0");
    if (!(e.target as HTMLInputElement).checked) {
      cancelClipboardAutoClear(updateClipboardCountdown);
    }
  });

  byId("phoneticBtn").addEventListener("click", () => {
    const drawer = byId("phoneticDrawer");
    const willOpen = drawer.classList.contains("hidden");
    drawer.classList.toggle("hidden", !willOpen);
    byId("phoneticBtn").setAttribute("aria-expanded", String(willOpen));
    renderPhoneticDrawer();
  });

  // QR Dialog
  const qrDialog = byId<HTMLDialogElement>("qrDialog");
  byId("qrBtn").addEventListener("click", () => {
    qrMode = "secret";
    renderQrDialog();
    qrDialog.showModal();
  });
  byId("qrModeSecretBtn").addEventListener("click", () => {
    qrMode = "secret";
    renderQrDialog();
  });
  byId("qrModeWifiBtn").addEventListener("click", () => {
    qrMode = "wifi";
    renderQrDialog();
  });
  ["qrWifiSsid", "qrWifiSec", "qrWifiHidden"].forEach((id) => {
    byId(id).addEventListener("input", renderQrDialog);
    byId(id).addEventListener("change", renderQrDialog);
  });
  byId("qrDownloadBtn").addEventListener("click", () => {
    const svg = byId("qrMount").querySelector("svg");
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = qrMode === "wifi" ? "passg-wifi-qr.svg" : "passg-secret-qr.svg";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  byId("qrCloseBtn").addEventListener("click", () => void closeModalDialog(qrDialog));
  byId("qrDoneBtn").addEventListener("click", () => void closeModalDialog(qrDialog));

  // Batch Dialog
  const batchDialog = byId<HTMLDialogElement>("batchDialog");
  byId("batchBtn").addEventListener("click", async () => {
    updateBatchCountPressed();
    await renderBatchDialog();
    batchDialog.showModal();
  });
  byId("batchCloseBtn").addEventListener("click", () => void closeModalDialog(batchDialog));
  byId("batchRegenBtn").addEventListener("click", () => void renderBatchDialog());
  document.querySelectorAll<HTMLButtonElement>("[data-batch-count]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentBatchCount = Number(btn.dataset.batchCount) || 5;
      updateBatchCountPressed();
      void renderBatchDialog();
    });
  });
  byId("batchCopyAllBtn").addEventListener("click", () => {
    void copyToClipboard(currentBatchItems.map((i) => i.value).join("\n"), {
      label: "Copied batch to clipboard",
      autoClearSeconds: getAutoClearSeconds(),
      onTick: updateClipboardCountdown,
    });
  });

  const downloadBatchAs = async (format: ExportFormat) => {
    const mode: CredentialType =
      activeMode === "audit" ? "password" : (activeMode as CredentialType);
    const passphrase = byId<HTMLInputElement>("batchExportPassphrase").value;
    try {
      const file = await formatBatchExport(currentBatchItems, mode, format, passphrase);
      const blob = new Blob([file.content], { type: file.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      flashToast(`Exported ${file.filename}`, "success");
    } catch (err) {
      flashToast(err instanceof Error ? err.message : "Export failed", "error");
    }
  };
  byId("batchExportTxtBtn").addEventListener("click", () => void downloadBatchAs("txt"));
  byId("batchExportCsvBtn").addEventListener("click", () => void downloadBatchAs("csv"));
  byId("batchExportEnvBtn").addEventListener("click", () => void downloadBatchAs("env"));
  byId("batchExportEncBtn").addEventListener("click", () => void downloadBatchAs("encrypted-json"));

  // Audit controls
  byId("auditForm").addEventListener("submit", (e) => e.preventDefault());
  byId("vaultPinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    byId("vaultSaveBtn").click();
  });
  byId("batchEncForm").addEventListener("submit", (e) => e.preventDefault());
  byId<HTMLInputElement>("auditInput").addEventListener("input", renderAuditView);
  byId("auditUseCurrentBtn").addEventListener("click", () => {
    byId<HTMLInputElement>("auditInput").value = currentOutput;
    renderAuditView();
  });
  byId("auditRevealBtn").addEventListener("click", () => {
    const input = byId<HTMLInputElement>("auditInput");
    const btn = byId("auditRevealBtn");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.textContent = show ? "Hide" : "Show";
    btn.setAttribute("aria-pressed", String(show));
  });
  byId("auditHibpBtn").addEventListener("click", async () => {
    const btn = byId<HTMLButtonElement>("auditHibpBtn");
    const pwd = byId<HTMLInputElement>("auditInput").value;
    const status = byId("hibpStatus");
    if (!pwd) {
      status.className = "finding-item finding-warning";
      status.textContent = "Enter a password above first.";
      return;
    }
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    status.className = "muted";
    status.textContent = "Checking HIBP live v3 range (5-char SHA-1 prefix)...";
    try {
      const { pwnedCount, prefix } = await checkHibpPwned(pwd);
      if (byId<HTMLInputElement>("auditInput").value !== pwd) return;
      if (pwnedCount > 0) {
        status.className = "finding-item finding-critical";
        status.textContent = `Breached! Found in ${pwnedCount.toLocaleString()} breach records (prefix ${prefix}). Do not reuse this password.`;
      } else {
        status.className = pwd !== pwd.trim() ? "finding-item finding-warning" : "finding-item finding-ok";
        status.textContent =
          pwd !== pwd.trim()
            ? `Zero matches in HIBP live v3 (prefix ${prefix}). Note: your input has leading/trailing spaces, which changes the hash.`
            : `Zero matches found in HIBP live v3 Pwned Passwords corpus (prefix ${prefix}).`;
      }
    } catch (err) {
      status.className = "finding-item finding-warning";
      status.textContent = err instanceof Error ? err.message : "HIBP check failed.";
    } finally {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
    }
  });

  // History, Vault & Panic Wipe
  byId("vaultBtn").addEventListener("click", openVaultDialog);
  const vaultDialog = byId<HTMLDialogElement>("vaultDialog");
  byId("vaultCloseBtn").addEventListener("click", () => void closeModalDialog(vaultDialog));
  byId("vaultLockBtn").addEventListener("click", () => {
    vault.lock();
    renderHistory();
    void closeModalDialog(vaultDialog);
    flashToast("Vault locked", "info");
  });
  byId("vaultSaveBtn").addEventListener("click", async () => {
    const ttl = byId<HTMLSelectElement>("vaultTtlSelect").value as VaultTTL;
    const pin = byId<HTMLInputElement>("vaultPinInput").value;
    const errEl = byId("vaultDialogError");
    errEl.classList.add("hidden");

    try {
      if (ttl === "session") {
        if (
          vault.hasPersistedVault() &&
          !(await showConfirmDialog(
            "Switching to Session only deletes the encrypted history saved on this device. Continue?"
          ))
        ) {
          return;
        }
        await vault.setTTL("session");
        renderHistory();
        void closeModalDialog(vaultDialog);
        flashToast("History set to session RAM only", "info");
        return;
      }

      if (vault.hasPersistedVault() && !vault.isUnlocked()) {
        await vault.unlock(pin);
        await vault.setTTL(ttl);
      } else if (pin.length >= 4) {
        await vault.setupPin(pin, ttl);
      } else if (vault.isUnlocked()) {
        await vault.setTTL(ttl);
      } else {
        throw new Error("Enter a PIN (min 4 chars) to enable encrypted persistence.");
      }

      renderHistory();
      void closeModalDialog(vaultDialog);
      flashToast("Encrypted vault updated", "success");
    } catch (err) {
      errEl.textContent = err instanceof Error ? err.message : "Vault operation failed.";
      errEl.classList.remove("hidden");
    }
  });

  const handleClearHistory = async () => {
    if (isPrivateMode) return;
    const confirmed = await showConfirmDialog("Are you sure you want to clear your history?");
    if (confirmed) {
      await vault.clearHistory();
      renderHistory();
      flashToast("History cleared", "info");
      announce("History cleared");
    }
  };
  byId("clearHistoryBtn").addEventListener("click", () => void handleClearHistory());
  byId("panicWipeBtn").addEventListener("click", () => void triggerPanicWipe());

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return;

    if (e.altKey && !e.shiftKey && e.code === "KeyG") {
      e.preventDefault();
      void doGenerate(true);
    } else if (e.altKey && !e.shiftKey && e.code === "KeyC") {
      e.preventDefault();
      handleCopy();
    } else if (e.altKey && !e.shiftKey && e.code === "KeyX") {
      e.preventDefault();
      void handleClearHistory();
    }
  });

  // Preload datasets cleanly and run initial generation
  void loadEmojis().then(() => {
    if (pwdOptions.mode === "advanced" && pwdOptions.emoji) {
      updatePoolSummary();
    }
  });
  void loadWordlist(phraseOptions.wordlist);

  if (activeMode !== "audit") {
    await doGenerate(true);
  } else {
    renderAuditView();
  }
  renderHistory();
  registerServiceWorker();

  // Keep reference to getJSONArray/randInt used cleanly
  void getJSONArray;
  void randInt;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => void init());
} else {
  void init();
}
