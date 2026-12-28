// XP art for the LapseOS container — real extracted bitmaps, functional code.
//
// This maps each container app to a genuine XP icon (shell32/moricons +
// per-program dumps, verified in src/xp-assets). Sizes resolve like the
// spoofer does: native 16px for titlebars/taskbar/lists, 32px for desktop/
// menus, 48px for large views. Stored paths stay base-32px so old saves keep
// working.
//
// Verified IDs (DLL-audited): My Computer 16, Recycle 32, IE blue-E 512,
// Notepad = notepad_pad (NOTEPAD.EXE group 2), Paint = paint_cup (true exe
// cup), My Docs = mydocs_folder, My Pics = mypics_folder (shell32_236 exact),
// My Music = shell32_237, Control Panel = 20, calc/cmd/hammer/hlmv/wordpad
// + tray_volume/mute/hotplug/lan from the binary batch. See src/README of the
// spoofer (scratch) for the full audit.

const BASE = "src/xp-assets/icons/";
const SIZES = "src/xp-assets/icons/sizes/";

const APP_ICON = {
  terminal: "cmd_exe.png",
  files: "shell32_4.png",
  browser: "explorer_globe.png",
  editor: "notepad_pad.png",
  chat: "oe_globe.png",
  jobs: "taskmgr.png",
  monitor: "sysdm_system.png",
  preview: "explorer_doc.png",
  image: "mypics_folder.png",
  notes: "wordpad_exe.png",
  calc: "calc_exe.png",
  paint: "paint_cup.png",
  mine: "winmine.png",
  settings: "shell32_20.png",
  canvas: "extra_img.png",
  chart: "office_excel_app.png",
};

// Bases that have native 16/48px variants in sizes/ (must match sizes/ dir).
const HAS_SIZES = new Set([
  "appwiz", "calc_exe", "cmd_exe", "desk_display", "dialer_globe",
  "explorer_doc", "explorer_globe", "hammer_exe", "hearts", "hlmv_exe",
  "hypertrm_phone", "inetcpl", "mmsys_sound", "mplay_old", "msn_butterfly",
  "mydocs_folder", "mymusic_folder", "mypics_folder", "notepad_pad",
  "oe_globe", "oe_reply", "oe_sendrecv", "office_access_app",
  "office_excel_app", "office_excel_doc", "office_outlook_app",
  "office_picture_app", "office_ppt_app", "office_ppt_doc",
  "office_pub_app", "office_pub_doc", "office_word_app", "office_word_doc",
  "paint_cup", "pinball_ball", "power_opt", "shell32_1001", "shell32_16",
  "shell32_33", "shell32_35", "shell32_40", "shell32_44", "shell32_46",
  "shell32_5", "shield_center", "sysdm_system", "taskmgr",
  "update_cd", "winmine", "wmm_reel", "wordpad_exe",
]);

function baseOf(file) {
  return String(file || "").replace(/\.png$/i, "");
}

export function xpIconFor(app, px) {
  const file = APP_ICON[app] || "shell32_2.png";
  const base = baseOf(file);
  px = px || 32;
  if (HAS_SIZES.has(base)) {
    if (px <= 16) return SIZES + base + "_16.png";
    if (px >= 48) return SIZES + base + "_48.png";
  }
  return BASE + file;
}

export function xpIconImg(app, px, cls) {
  const img = document.createElement("img");
  img.src = xpIconFor(app, px);
  img.width = px || 32;
  img.height = px || 32;
  img.draggable = false;
  img.alt = "";
  if (cls) img.className = cls;
  // XP icons are pixel art with real alpha — never blur them.
  img.style.imageRendering = "auto";
  return img;
}

export const XP_STARTFLAG = "src/xp-assets/startflag.png";
export const XP_BLISS = "src/xp-assets/bliss.jpg";
export const XP_USERPIC = "src/xp-assets/userpics/astronaut.png";

// Desktop icons: name -> { label, icon file, app, open spec }.
// Icons resolve through the same sizes/ logic as app icons.
const DESKTOP_ICON_FILE = {
  mycomp: "shell32_16.png",
  recycle: "shell32_32.png",
  recycleFull: "shell32_33.png",
  docs: "mydocs_folder.png",
  ie: "explorer_globe.png",
  notepad: "notepad_pad.png",
  paint: "paint_cup.png",
  mine: "winmine.png",
  terminal: "cmd_exe.png",
  pics: "mypics_folder.png",
  settings: "shell32_20.png",
};

export function xpDesktopIcon(name, px) {
  const file = DESKTOP_ICON_FILE[name] || "shell32_2.png";
  const base = baseOf(file);
  px = px || 32;
  if (HAS_SIZES.has(base)) {
    if (px <= 16) return SIZES + base + "_16.png";
    if (px >= 48) return SIZES + base + "_48.png";
  }
  return BASE + file;
}
