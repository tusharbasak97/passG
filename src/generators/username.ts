import { pick, randFloat, randInt } from "../crypto/random";
import { sanitizeHandleToken, sanitizeKeyword } from "../utils/sanitizer";

/**
 * Username Studio:
 * - Expanded wordlists to prevent frequent collisions.
 * - Modes: Random, Professional, Gamer, Custom Pattern (`{adj}_{noun}{2d}`).
 * - Platform rule presets: Any, GitHub, Discord, X, Reddit.
 * - OWASP-aligned keyword allowlist sanitization.
 */

export type UsernameStyle = "random" | "professional" | "gamer" | "custom";
export type PlatformPreset = "any" | "github" | "discord" | "x" | "reddit";

export interface UsernameOptions {
  keyword: string;
  styles: UsernameStyle[];
  platform: PlatformPreset;
  pattern: string;
}

export const DEFAULT_USERNAME_OPTIONS: UsernameOptions = {
  keyword: "",
  styles: ["random"],
  platform: "any",
  pattern: "{adj}_{noun}{2d}",
};

const MODERN_ADJECTIVES = [
  "Swift", "Bright", "Dark", "Silent", "Mighty", "Fierce", "Noble", "Wild",
  "Cosmic", "Electric", "Quantum", "Crystal", "Shadow", "Thunder", "Neon", "Cyber",
  "Digital", "Mystic", "Storm", "Frost", "Blaze", "Steel", "Iron", "Crimson",
  "Azure", "Emerald", "Nova", "Prime", "Core", "Next", "True", "Urban",
  "North", "Blue", "Clear", "Flex", "Pure", "Apex", "Pulse", "Smart",
  "Edge", "Obsidian", "Cobalt", "Solar", "Lunar", "Astral", "Velvet", "Hyper",
  "Zero", "Alpha", "Vector", "Static", "Kinetic", "Prism", "Arctic", "Ember",
  "Aether", "Signal", "Cipher", "Silent", "Vortex", "Pixel", "Turbo", "Echo",
];

const MODERN_NOUNS = [
  "Wolf", "Tiger", "Eagle", "Lion", "Bear", "Fox", "Hawk", "Panther",
  "Ninja", "Samurai", "Knight", "Warrior", "Hunter", "Ranger", "Sage", "Wizard",
  "Striker", "Phantom", "Specter", "Ghost", "Viper", "Cobra", "Raven", "Falcon",
  "Dragon", "Phoenix", "Titan", "Guardian", "Champion", "Legend", "Labs", "Works",
  "Desk", "Link", "Grid", "Ops", "Logic", "Layer", "Mode", "Flow",
  "Shift", "Loop", "Form", "Point", "Nest", "Peak", "Node", "Core",
  "Forge", "Vault", "Byte", "Spark", "Pulse", "Drift", "Quill", "Atlas",
  "Beacon", "Relay", "Orbit", "Matrix", "Vector", "Shield", "Zenith", "Anchor",
];

const FIRST_NAMES = [
  "Alex", "Jordan", "Morgan", "Taylor", "Avery", "Cameron", "Sydney", "Drew",
  "Logan", "Riley", "Casey", "Parker", "Reese", "Emerson", "Harper", "Rowan",
  "Blake", "Hayden", "Payton", "Quinn", "Devon", "Skyler", "Kendall", "Sage",
  "Ellis", "Finley", "Adrian", "Julian", "Nolan", "Maya", "Elena", "Claire",
  "Hannah", "Lucas", "Mateo", "Ethan", "Liam", "Aria", "Noah", "Nadia",
  "Soren", "Kiran", "Tariq", "Rohan", "Priya", "Elena", "Mina", "Caleb",
];

const LAST_NAMES = [
  "Hughes", "Carter", "Bennett", "Morgan", "Reynolds", "Clark", "Dawson", "Ellis",
  "Foster", "Grant", "Hayes", "Jensen", "Keller", "Lawson", "Monroe", "Nash",
  "Porter", "Quincy", "Ramsey", "Sutton", "Mercer", "Vance", "Cross", "Sterling",
  "Bishop", "Wells", "Brooks", "Reed", "Palmer", "Warren", "Cole", "Hayes",
  "Chambers", "Griffin", "Harper", "Baxter", "Fleming", "Kerr", "Sloan", "Tate",
  "Basak", "Patel", "Chen", "Sato", "Kowalski", "Lindqvist", "Moreau", "Silva",
];

const GAMER_PREFIXES = [
  "xX", "i", "The", "Mr", "Dr", "Sir", "Lord", "Dark", "Pro", "iAm",
  "Its", "Real", "True", "Epic", "Super", "Ultra", "Neo", "Hyper", "Zero",
];

const GAMER_SUFFIXES = [
  "Xx", "Gaming", "TV", "YT", "TTV", "HD", "Pro", "Elite", "Master", "Legend",
  "Official", "OG", "FPS", "GG", "Prime", "X", "Dev",
];

const LEET_MAP: Record<string, readonly string[]> = {
  a: ["4", "a"],
  e: ["3", "e"],
  i: ["1", "i"],
  o: ["0", "o"],
  s: ["5", "s"],
  t: ["7", "t"],
  l: ["1", "l"],
  g: ["9", "g"],
};

function capitalize(value: string): string {
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function applyLeetSpeak(text: string, intensity = 0.4): string {
  let out = "";
  for (const ch of text) {
    const replacements = LEET_MAP[ch.toLowerCase()];
    if (replacements && randFloat() < intensity) {
      out += pick(replacements);
    } else {
      out += ch;
    }
  }
  return out;
}

function formatProfessionalHandle(first: string, last: string): string {
  const f = first || "alex";
  const l = last || "carter";
  const formats = [
    `${f}.${l}`,
    `${f}_${l}`,
    `${f}${l}`,
    `${l}.${f}`,
    `${f[0]}${l}`,
    `${f}.${l}${randInt(90) + 10}`,
  ];
  return pick(formats);
}

function generateProfessional(seed: string): string {
  if (seed) {
    const parts = seed.split(/\s+/);
    if (parts.length >= 2) {
      const f = sanitizeHandleToken(parts[0]);
      const l = sanitizeHandleToken(parts[parts.length - 1]);
      if (f && l) return formatProfessionalHandle(f, l);
    }
    const single = sanitizeHandleToken(seed);
    if (single) {
      return randInt(2) === 0
        ? formatProfessionalHandle(sanitizeHandleToken(pick(FIRST_NAMES)), single)
        : formatProfessionalHandle(single, sanitizeHandleToken(pick(LAST_NAMES)));
    }
  }
  return formatProfessionalHandle(
    sanitizeHandleToken(pick(FIRST_NAMES)),
    sanitizeHandleToken(pick(LAST_NAMES))
  );
}

function generateGamer(seed: string, safeAsciiOnly: boolean): string {
  const cleanSeed = sanitizeHandleToken(seed);
  let base = cleanSeed || `${pick(MODERN_ADJECTIVES)}${pick(MODERN_NOUNS)}`;
  base = applyLeetSpeak(base, safeAsciiOnly ? 0.35 : 0.45);
  if (randFloat() < 0.5) base = `${pick(GAMER_PREFIXES)}${base}`;
  if (randFloat() < 0.5) base = `${base}${pick(GAMER_SUFFIXES)}`;
  if (randFloat() < 0.6) base += String(randInt(900) + 100);
  return base;
}

function generateRandom(seed: string): string {
  const cleaned = sanitizeHandleToken(seed);
  if (cleaned) {
    return randInt(2) === 0
      ? `${capitalize(cleaned)}${pick(MODERN_NOUNS)}`
      : `${pick(MODERN_ADJECTIVES)}${capitalize(cleaned)}`;
  }
  let handle = `${pick(MODERN_ADJECTIVES)}${pick(MODERN_NOUNS)}`;
  if (handle.length < 12 && randFloat() < 0.55) {
    handle += String(randInt(90) + 10);
  }
  return handle;
}

function generateFromPattern(pattern: string, seed: string): string {
  const rawPattern = (pattern || "{adj}_{noun}{2d}").slice(0, 64);
  const cleanedSeed = sanitizeHandleToken(seed) || sanitizeHandleToken(pick(MODERN_NOUNS));

  const replaced = rawPattern
    .replace(/\{adj\}/gi, () => pick(MODERN_ADJECTIVES))
    .replace(/\{noun\}/gi, () => pick(MODERN_NOUNS))
    .replace(/\{first\}/gi, () => pick(FIRST_NAMES))
    .replace(/\{last\}/gi, () => pick(LAST_NAMES))
    .replace(/\{kw\}/gi, () => capitalize(cleanedSeed))
    .replace(/\{2d\}/gi, () => String(randInt(90) + 10))
    .replace(/\{3d\}/gi, () => String(randInt(900) + 100))
    .replace(/\{4d\}/gi, () => String(randInt(9000) + 1000));

  // Keep only safe handle characters from user pattern template
  return replaced.replace(/[^a-zA-Z0-9_.-]/g, "") || generateRandom(seed);
}

/** Enforce platform-specific character allowlists and length bounds. */
export function applyPlatformRules(handle: string, platform: PlatformPreset): string {
  switch (platform) {
    case "github": {
      // GitHub: alphanumeric + single non-consecutive hyphens, no leading/trailing hyphen, max 39
      let out = handle
        .replace(/[^a-zA-Z0-9-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 39)
        .replace(/-+$/g, "");
      if (!out) out = `${pick(MODERN_ADJECTIVES)}-${pick(MODERN_NOUNS)}`;
      return out.slice(0, 39);
    }
    case "discord": {
      // Discord: lowercase a-z0-9_., no consecutive dots, 2..32 chars
      let out = handle
        .toLowerCase()
        .replace(/[^a-z0-9_.]/g, "_")
        .replace(/\.{2,}/g, ".")
        .replace(/^\.|\.$/g, "")
        .slice(0, 32);
      if (out.length < 2) out = `${out || "user"}${randInt(90) + 10}`;
      return out;
    }
    case "x": {
      // X / Twitter: alphanumeric + underscore, 4..15 chars
      let out = handle.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 15);
      while (out.length < 4) out += String(randInt(10));
      return out;
    }
    case "reddit": {
      // Reddit: a-zA-Z0-9_-, 3..20 chars
      let out = handle.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 20);
      while (out.length < 3) out += String(randInt(10));
      return out;
    }
    case "any":
    default:
      return handle;
  }
}

export function generateUsername(partialOptions: Partial<UsernameOptions> = {}): string {
  const opts: UsernameOptions = { ...DEFAULT_USERNAME_OPTIONS, ...partialOptions };
  const safeSeed = sanitizeKeyword(opts.keyword);
  const styles = opts.styles.length > 0 ? opts.styles : (["random"] as UsernameStyle[]);
  const chosenStyle = styles[randInt(styles.length)];

  let raw = "";
  switch (chosenStyle) {
    case "professional":
      raw = generateProfessional(safeSeed);
      break;
    case "gamer":
      raw = generateGamer(safeSeed, true);
      break;
    case "custom":
      raw = generateFromPattern(opts.pattern, safeSeed);
      break;
    case "random":
    default:
      raw = generateRandom(safeSeed);
      break;
  }

  return applyPlatformRules(raw, opts.platform);
}
