import { encode } from "uqr";

/**
 * Zero-network SVG QR code generator for secrets and WPA/WPA2/WPA3 Wi-Fi handoff.
 */

export type WifiSecurityType = "WPA" | "WEP" | "nopass";

function escapeWifiField(value: string): string {
  return value.replace(/([\\;,:"])/g, "\\$1");
}

/** Format a standard Wi-Fi QR payload (`WIFI:T:WPA;S:<ssid>;P:<pass>;;`). */
export function formatWifiQrPayload(
  ssid: string,
  password: string,
  security: WifiSecurityType = "WPA",
  hidden = false
): string {
  const safeSsid = escapeWifiField(ssid.trim());
  const safePass = escapeWifiField(password);
  const parts = [`WIFI:T:${security};`, `S:${safeSsid};`];
  if (security !== "nopass") {
    parts.push(`P:${safePass};`);
  }
  if (hidden) {
    parts.push("H:true;");
  }
  parts.push(";");
  return parts.join("");
}

/** Generate a QR matrix and build a crisp accessible `<svg>` element without raw `innerHTML`. */
export function buildQrSvgElement(
  payload: string,
  accessibleLabel = "QR code for active secret"
): SVGSVGElement {
  const { data, size } = encode(payload, { ecc: "M", border: 2 });
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", accessibleLabel);
  svg.setAttribute("class", "qr-svg");
  svg.setAttribute("width", "220");
  svg.setAttribute("height", "220");

  const bg = document.createElementNS(ns, "rect");
  bg.setAttribute("width", String(size));
  bg.setAttribute("height", String(size));
  bg.setAttribute("fill", "#ffffff");
  bg.setAttribute("rx", "1");

  let pathData = "";
  for (let y = 0; y < size; y++) {
    const row = data[y];
    for (let x = 0; x < size; x++) {
      if (row[x]) {
        pathData += `M${x},${y}h1v1h-1z`;
      }
    }
  }

  const modules = document.createElementNS(ns, "path");
  modules.setAttribute("d", pathData);
  modules.setAttribute("fill", "#0b1020");

  svg.append(bg, modules);
  return svg;
}

/** Export raw QR data matrix size for testing without DOM. */
export function encodeQrMatrix(payload: string): { size: number; data: boolean[][] } {
  const result = encode(payload, { ecc: "M", border: 2 });
  return { size: result.size, data: result.data };
}
