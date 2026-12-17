import "server-only";

import { readFile } from "node:fs/promises";
import sharp from "sharp";

import { resolveLogoPath } from "@/lib/branding";
import { getBusinessProfile } from "@/lib/businessProfile";
import { loadDesignFonts } from "@/lib/design/fonts";
import { renderDesignToPng } from "@/lib/design/renderDesign";
import { firstSubSlotNumber, formationLines, GAA_CODE_LABEL } from "./model";
import type { TeamSheetView } from "./store";

function esc(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateNice(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

async function logoDataUri(): Promise<string | null> {
  const logoPath = resolveLogoPath();
  if (!logoPath) return null;
  try {
    const raw = await readFile(logoPath);
    const png = await sharp(raw).resize({ width: 120, height: 120, fit: "inside" }).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * Render a 1080×1350 (4:5 Instagram & WhatsApp ready) GAA team-sheet PNG
 * showing club name/crest, match details, authentic 1-3-3-2-3-3 pitch layout
 * in squad colours, and the substitutes bench.
 */
export async function renderTeamSheetPng(sheet: TeamSheetView): Promise<Buffer> {
  const profile = getBusinessProfile();
  const clubName = profile.businessName || "GAA Club";
  const logo = await logoDataUri();
  const fonts = await loadDesignFonts("Inter", "Archivo");

  const primary = sheet.primaryColour?.trim() || "#1d4ed8";
  const secondary = sheet.secondaryColour?.trim() || "#facc15";
  const lines = formationLines(sheet.format);
  const firstSub = firstSubSlotNumber(sheet.format);
  const slotMap = new Map(sheet.slots.map((s) => [s.slotNumber, s]));
  const subs = sheet.slots.filter((s) => s.slotNumber >= firstSub).sort((a, b) => a.slotNumber - b.slotNumber);

  const ev = sheet.event;
  const matchHeading = ev?.opponent
    ? `${clubName} v ${ev.opponent}`
    : sheet.title || sheet.squadName;

  const metaParts: string[] = [];
  if (ev?.competition) metaParts.push(ev.competition);
  if (ev?.date) metaParts.push(formatDateNice(ev.date));
  if (ev?.startTime) metaParts.push(`Throw-in ${ev.startTime}`);
  if (ev?.venueName) metaParts.push(ev.venueName);
  const metaLine = metaParts.join("  ·  ");

  const rowsHtml = lines
    .map((line) => {
      const cells = line.slots
        .map((def) => {
          const s = slotMap.get(def.slot);
          const name = s?.playerName || s?.customLabel || "TBC";
          const role = s?.roleBadge === "captain" ? " (C)" : s?.roleBadge === "vice_captain" ? " (VC)" : "";
          const parts = name.trim().split(/\s+/);
          const display = parts.length > 1 ? `${parts[0].charAt(0)}. ${parts.slice(1).join(" ")}` : name;
          return `<div style="display:flex;flex-direction:column;align-items:center;width:270px;padding:10px 8px;border-radius:14px;background:rgba(7,22,14,0.68);border:1.5px solid rgba(255,255,255,0.22);">
            <div style="display:flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:999px;background:${primary};border:3px solid ${secondary};color:#ffffff;font-size:20px;font-weight:700;margin-bottom:6px;">
              ${def.slot}
            </div>
            <div style="display:flex;font-size:19px;font-weight:700;color:#ffffff;text-align:center;">
              ${esc(display + role)}
            </div>
            <div style="display:flex;font-size:12px;font-weight:500;color:rgba(255,255,255,0.68);margin-top:2px;">
              ${esc(def.shortLabel)}
            </div>
          </div>`;
        })
        .join("");

      return `<div style="display:flex;flex-direction:row;justify-content:center;gap:22px;width:100%;">
        ${cells}
      </div>`;
    })
    .join("");

  const subsText = subs.length
    ? subs
        .map((s) => `${s.slotNumber}. ${s.playerName || s.customLabel || "Sub"}`)
        .join("   ·   ")
    : "";

  const html = `<div style="display:flex;flex-direction:column;width:1080px;height:1350px;background:#0a1f14;color:#ffffff;font-family:Inter;padding:42px 46px;justify-content:space-between;">
    <div style="display:flex;flex-direction:row;align-items:center;justify-content:space-between;border-bottom:2px solid ${secondary};padding-bottom:20px;">
      <div style="display:flex;flex-direction:column;gap:6px;max-width:820px;">
        <div style="display:flex;flex-direction:row;align-items:center;gap:12px;">
          <div style="display:flex;padding:5px 14px;border-radius:999px;background:${primary};border:1.5px solid ${secondary};font-size:15px;font-weight:700;color:#ffffff;">
            ${esc(sheet.squadName)}
          </div>
          <div style="display:flex;font-size:15px;font-weight:500;color:rgba(255,255,255,0.75);">
            ${esc(GAA_CODE_LABEL[sheet.squadCode])} · ${sheet.format}-a-side
          </div>
        </div>
        <div style="display:flex;font-family:Archivo;font-size:38px;font-weight:700;color:#ffffff;line-height:1.12;margin-top:4px;">
          ${esc(matchHeading)}
        </div>
        ${
          metaLine
            ? `<div style="display:flex;font-size:18px;font-weight:500;color:rgba(255,255,255,0.8);margin-top:2px;">${esc(metaLine)}</div>`
            : ""
        }
      </div>
      ${
        logo
          ? `<img src="${logo}" style="width:92px;height:92px;object-fit:contain;border-radius:14px;background:rgba(255,255,255,0.06);padding:6px;" />`
          : `<div style="display:flex;width:78px;height:78px;border-radius:999px;background:${primary};border:3px solid ${secondary};align-items:center;justify-content:center;font-family:Archivo;font-size:28px;font-weight:700;color:#ffffff;">${esc(clubName.slice(0, 2).toUpperCase())}</div>`
      }
    </div>

    <div style="display:flex;flex-direction:column;flex:1;justify-content:space-between;margin-top:22px;margin-bottom:18px;padding:26px 20px;border-radius:20px;background:#134427;border:2px solid rgba(255,255,255,0.22);">
      ${rowsHtml}
    </div>

    ${
      subsText
        ? `<div style="display:flex;flex-direction:column;gap:6px;padding:14px 18px;border-radius:14px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.14);">
            <div style="display:flex;font-size:14px;font-weight:700;color:${secondary};">Substitutes</div>
            <div style="display:flex;flex-wrap:wrap;font-size:16px;font-weight:500;color:rgba(255,255,255,0.9);line-height:1.4;">
              ${esc(subsText)}
            </div>
          </div>`
        : `<div style="display:flex;justify-content:space-between;font-size:14px;color:rgba(255,255,255,0.55);padding:4px 2px;">
            <div style="display:flex;">${esc(clubName)}</div>
            <div style="display:flex;">${esc(sheet.squadName)}</div>
          </div>`
    }
  </div>`;

  return renderDesignToPng(html, 1080, 1350, fonts);
}
