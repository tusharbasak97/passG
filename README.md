<!-- Epic Header -->
<div align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&height=180&color=gradient&customColorList=12&text=PassG%20v2.0&fontColor=fff&fontSize=35&animation=fadeIn&fontAlignY=35&desc=Zero-Knowledge%20Password%20%26%20Entropy%20Security%20Suite&descAlignY=55&descSize=15" alt="Header"/>
</div>

# PassG (v2.0.0) — Secure Passwords, Passphrases, Secrets & Audit

PassG is a 100% client-side, air-gapped cryptographic security instrument engineered with **Vite**, **TypeScript**, **Web Crypto**, **OKLCH CSS Color Level 4**, and zero external runtime dependencies. Generate high-entropy passwords, EFF/BIP-39 passphrases, pronounceable secrets, developer tokens, and platform-safe usernames—or audit existing credentials completely offline.

Live deployment target: **Vercel** (`https://pass-g-kohl.vercel.app`)

---

## Why Trust PassG?

1. **Air-Gapped by Default**: Zero outbound requests during generation, auditing, QR rendering, batch export, or encrypted vault storage. No analytics, trackers, or third-party font/icon CDNs—fonts (`@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`) and inline SVGs are completely self-hosted.
2. **Unbiased CSPRNG (`crypto.getRandomValues`)**: Zero `Math.random()`. All selection, Fisher-Yates shuffles, and word/character draws use 32-bit rejection sampling (`0x1_0000_0000 - (0x1_0000_0000 % range)`).
3. **True Information Entropy & Realism**: Computes combinatoric log2 bits (with replacement where applicable) plus multi-tier crack-time estimates (`100/hr` throttled online, `10^4/s` Argon2/bcrypt, `10^11/s` multi-GPU raw hash).
4. **Encrypted Local Vault (`PBKDF2-SHA256` + `AES-256-GCM`)**: History stays ephemeral in RAM by default. Setting a Vault PIN derives a 256-bit key (`310,000` PBKDF2-SHA256 iterations) with auto-burn TTL (`session`, `15m`, `24h`, `7d`) and a one-click **Panic Wipe** (`RAM + Vault + Output + Clipboard`).
5. **Strict Security Headers**: Vercel configuration enforces strict CSP (`script-src 'self'`, `style-src 'self'`, zero `'unsafe-inline'`), HSTS, `X-Frame-Options: DENY`, COOP, and CORP.

---

## Key Capabilities

- **Password Studio (`10–20` Normal, default `12` / `8–18` Advanced, default `10`)**: Quick presets per mode, lookalike exclusion (`i, I, l, L, 1, |, o, O, 0`), plus Advanced Modal for custom symbol exclusion, non-Latin curated scripts, runtime tofu-filtered emojis, guaranteed character classes, and balanced distribution.
- **Passphrase Generator (`3–10` words)**: Offline wordlists (**EFF Large 7,776**, **EFF Short 1,296**, **BIP-39 2,048**), separators (`Digit+Symbol`, `-`, `_`, `.`, space), casing styles (`Title`, `lower`, `camel`, `UPPER`, `Random`). Words are independent CSPRNG draws, so no extra shuffle is applied.
- **Pronounceable Mode**: Alternating CV/CVC phonetic syllable blocks (`3–8`, default `5` ≈ 72 bits) with optional digits, trailing symbol, and capitalization.
- **Developer Secrets**: Prefixed API Keys (`128/256/512-bit`), Cryptographic Hex, Base64URL Tokens, UUID v4 (Random), UUID v7 (time-ordered IDs, not secrets), WPA3/WPA2 63-char keys, Smart PINs (anti-run/anti-repeat), and 8/10 Base32 Recovery Grids.
- **Username Studio**: Multi-style generation (`Random`, `Professional`, `Gamer`, custom `{adj}_{noun}{2d}` patterns) with **GitHub**, **Discord**, **X/Twitter**, and **Reddit** rule enforcement and OWASP keyword sanitization.
- **Offline Password Auditor + Opt-In HIBP**: Offline crack-time scoring, keyboard-walk checks, sequence checks, leetspeak and diacritic-folded dictionary matching, per-position Unicode credit, and calendar-year detection, plus strictly opt-in SHA-1 k-Anonymity HIBP prefix checking.
- **Workflow Power Tools**: `Intl.Segmenter` colorized syntax tokenizing + **NATO Phonetic** drawer, offline **SVG QR** & `WIFI:` QR export, unique **Batch** export (`.txt`, `.csv`, `.env`, AES-256-GCM `.encrypted.json`), OKLCH themes (`deep-void`, `oled`, `terminal`, `light`), and keyboard shortcuts (`Alt+G`, `Alt+C`, `Alt+X`).
- **Industry-Ready Metadata & PWA**: Versioned Service Worker cache (`sw.js`), `/site.webmanifest`, `/robots.txt`, `/sitemap.xml`, `/humans.txt`, `/llms.txt`, `/llms-full.txt`, and `/.well-known/security.txt`.

---

## Development & Build (Vercel Ready)

```bash
git clone https://github.com/tusharbasak97/passG.git
cd passG
npm install

# Run unit tests (crypto, entropy, generators, wordlists)
npm test

# Start local Vite dev server
npm run dev

# Type-check, build dist/, sync metadata dates & precache sw.js
npm run build

# Preview production bundle with Vercel-matching security headers
npm run preview
```

---

## License

Licensed under the MIT License — see [LICENSE](LICENSE) (`© 2027 Tushar Basak`).

---

**Tushar Basak** — Cybersecurity Analyst ([Portfolio](https://tusharbasak.vercel.app/) · [Link in Bio](https://tusharbasak97.github.io/link-in-bio-website-dark/) · [LinkedIn](https://www.linkedin.com/in/tusharbasak97/) · [GitHub](https://github.com/tusharbasak97))

<!-- Epic Footer -->
<div align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList=12&height=100&section=footer&animation=twinkling" alt="Footer"/>
</div>
