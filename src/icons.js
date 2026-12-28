// The LapseOS icon set: one 24x24 stroke drawing per name, drawn with
// `currentColor` so an icon takes the colour of whatever it sits in.
//
//   iconSvg("files")        -> the <svg> markup, for innerHTML
//   iconEl("files", cls)    -> a <span class="icWrap …"> holding it, for appendChild
//   hydrateIcons(root)      -> fills every [data-icon] element in `root`
//
// The colour comes from CSS (`color:`), the size from the element's font-size
// (the svg is 1em square), so the existing `.dtMenuIcon{font-size:15px}` rules
// keep working unchanged.

const BODY = {
  // --- apps ---------------------------------------------------------------
  terminal:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7.5 9.5 10.5 12l-3 2.5"/><path d="M13 14.5h4"/>',
  files:
    '<path d="M3 7.2A1.8 1.8 0 0 1 4.8 5.4h3.6l2 2.2h8.8A1.8 1.8 0 0 1 21 9.4v8.4A1.8 1.8 0 0 1 19.2 19.6H4.8A1.8 1.8 0 0 1 3 17.8z"/>',
  editor:
    '<path d="M9 8 5.2 12 9 16"/><path d="M15 8l3.8 4L15 16"/><path d="M13.2 5 10.8 19"/>',
  browser:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14.5 14.5 0 0 1 0 18 14.5 14.5 0 0 1 0-18z"/>',
  preview:
    '<path d="M2.2 12S5.8 5.5 12 5.5 21.8 12 21.8 12 18.2 18.5 12 18.5 2.2 12 2.2 12z"/><circle cx="12" cy="12" r="2.6"/>',
  canvas:
    '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M3 14.5 7.5 10l4 4 3.2-3.2L21 14.5"/><path d="M8 20.5h8"/>',
  chart:
    '<path d="M3.5 3.5v17h17"/><path d="M8 17v-5"/><path d="M12.5 17V8"/><path d="M17 17V5.5"/>',
  jobs:
    '<path d="M9 6h11.5M9 12h11.5M9 18h11.5"/><circle cx="4.5" cy="6" r="1.4"/><circle cx="4.5" cy="12" r="1.4"/><circle cx="4.5" cy="18" r="1.4"/>',
  monitor:
    '<path d="M2.5 12h4l2.4-6.2L13.5 18l2.3-6h5.7"/>',
  settings:
    '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="17" r="2"/>',
  chat:
    '<path d="M20.5 15.2a2 2 0 0 1-2 2H8.4L3.5 20.5V5.2a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 12.8h5"/>',
  calc:
    '<rect x="5" y="2.5" width="14" height="19" rx="2.2"/><rect x="8" y="6" width="8" height="3.4" rx="1"/><path d="M9 13h.01M12 13h.01M15 13h.01M9 17h.01M12 17h.01M15 17h.01"/>',
  notes:
    '<path d="M5 3.5h8.5L19 9v11.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1z"/><path d="M13.5 3.5V9H19"/><path d="M8 13.5h7M8 17h4.5"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2.2"/><circle cx="8.4" cy="9.4" r="1.6"/><path d="M21 16.2 16.2 11l-6.4 6.4"/>',
  paint:
    '<path d="M12 3.2a8.8 8.8 0 0 0 0 17.6h1.3a1.9 1.9 0 0 0 1.5-3.1 1.9 1.9 0 0 1 1.5-3.1h1.9a3 3 0 0 0 3-3c0-4.6-4.1-8.4-9.2-8.4z"/><circle cx="7.8" cy="11.5" r="1"/><circle cx="10.4" cy="8.2" r="1"/><circle cx="14.8" cy="8.6" r="1"/>',
  json:
    '<path d="M9 4.5c-2.2 0-3 1.1-3 2.8v1.5c0 1.7-.9 2.5-2.4 2.7v.9c1.5.2 2.4 1 2.4 2.7v1.5c0 1.7.8 2.8 3 2.8"/><path d="M15 4.5c2.2 0 3 1.1 3 2.8v1.5c0 1.7.9 2.5 2.4 2.7v.9c-1.5.2-2.4 1-2.4 2.7v1.5c0 1.7-.8 2.8-3 2.8"/>',

  // --- ui -----------------------------------------------------------------
  start:
    '<path d="M12 2.6 14.1 8.4 20 10.5l-5.9 2.1L12 18.4l-2.1-5.8L4 10.5l5.9-2.1z"/>',
  search:
    '<circle cx="11" cy="11" r="6.6"/><path d="M20 20l-3.7-3.7"/>',
  refresh:
    '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><path d="M20.8 3.6v5.2h-5.2"/>',
  plus:
    '<path d="M12 5v14M5 12h14"/>',
  check:
    '<path d="M5 12.6 9.4 17 19 7.4"/>',
  close:
    '<path d="M6 6l12 12M18 6 6 18"/>',
  minimise:
    '<path d="M6 12h12"/>',
  maximise:
    '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  restore:
    '<rect x="7.5" y="3.5" width="13" height="13" rx="2"/><path d="M16.5 20.5H5.5a2 2 0 0 1-2-2V7.5"/>',
  expand:
    '<path d="M9 3.5H4.5a1 1 0 0 0-1 1V9M15 3.5h4.5a1 1 0 0 1 1 1V9M9 20.5H4.5a1 1 0 0 1-1-1V15M15 20.5h4.5a1 1 0 0 0 1-1V15"/>',
  collapse:
    '<path d="M3.5 9H8a1 1 0 0 0 1-1V3.5M20.5 9H16a1 1 0 0 1-1-1V3.5M3.5 15H8a1 1 0 0 1 1 1v4.5M20.5 15H16a1 1 0 0 0-1 1v4.5"/>',
  dots:
    '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  info:
    '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.2"/><path d="M12 7.8h.01"/>',
  feedback:
    '<path d="M20.5 14.8a2 2 0 0 1-2 2H8.4L3.5 20.2V4.9a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z"/><path d="M12 6.6l1.3 2.7 2.9.4-2.1 2 .5 2.9-2.6-1.4-2.6 1.4.5-2.9-2.1-2 2.9-.4z"/>',
  upload:
    '<path d="M12 16.5V4.5"/><path d="M7.3 9.2 12 4.5l4.7 4.7"/><path d="M4.5 19.5h15"/>',
  download:
    '<path d="M12 3.5v12"/><path d="M7.3 10.8 12 15.5l4.7-4.7"/><path d="M4.5 19.5h15"/>',
  folder:
    '<path d="M3 7.2A1.8 1.8 0 0 1 4.8 5.4h3.6l2 2.2h8.8A1.8 1.8 0 0 1 21 9.4v8.4A1.8 1.8 0 0 1 19.2 19.6H4.8A1.8 1.8 0 0 1 3 17.8z"/>',
  file:
    '<path d="M6 2.8h7l5 5v13.4H6z"/><path d="M13 2.8v5h5"/>',
  trash:
    '<path d="M4 6.5h16"/><path d="M9 6.5V4.6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1.9"/><path d="M6.5 6.5 7.3 20a1 1 0 0 0 1 .9h7.4a1 1 0 0 0 1-.9l.8-13.5"/>',
  rename:
    '<path d="M12 4.5v15"/><path d="M8.5 4.5h-2a1 1 0 0 0-1 1v3M15.5 4.5h2a1 1 0 0 1 1 1v3M8.5 19.5h-2a1 1 0 0 1-1-1v-3M15.5 19.5h2a1 1 0 0 0 1-1v-3"/><path d="M5 12h3M16 12h3"/>',
  copy:
    '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  cut:
    '<circle cx="6.5" cy="6.5" r="2.5"/><circle cx="6.5" cy="17.5" r="2.5"/><path d="M8.6 8.4 20 20"/><path d="M8.6 15.6 20 4"/>',
  paste:
    '<path d="M9 4.5h6M9 4.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-13a2 2 0 0 0-2-2"/><rect x="9" y="2.5" width="6" height="4" rx="1.4"/>',
  duplicate:
    '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M4.5 15.5h-1v-11a1 1 0 0 1 1-1h11v1"/>',
  eye:
    '<path d="M2.2 12S5.8 5.5 12 5.5 21.8 12 21.8 12 18.2 18.5 12 18.5 2.2 12 2.2 12z"/><circle cx="12" cy="12" r="2.6"/>',
  play:
    '<path d="M7 4.5 19 12 7 19.5z"/>',
  save:
    '<path d="M5 3.5h11L20.5 8v12.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/><path d="M8 3.5v5h7v-5"/><path d="M8 21.5v-6h8v6"/>',
  keyboard:
    '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.2 10h.01M9.4 10h.01M12.6 10h.01M15.8 10h.01M6.2 14h11.6"/>',
  mouse:
    '<rect x="7" y="2.6" width="10" height="18.8" rx="5"/><path d="M12 6.6v3.2"/>',
  chevron:
    '<path d="M9 6l6 6-6 6"/>',
  menu:
    '<path d="M4 7h16M4 12h16M4 17h16"/>',
  chevronDown:
    '<path d="M6 9l6 6 6-6"/>',
  chevronUp:
    '<path d="M6 15l6-6 6 6"/>',
  back:
    '<path d="M15 6l-6 6 6 6"/>',
  forward:
    '<path d="M9 6l6 6-6 6"/>',
  home:
    '<path d="M4 11.5 12 4l8 7.5"/><path d="M6.2 10.2V20h11.6v-9.8"/>',
  star:
    '<path d="M12 3.6l2.6 5.4 6 .8-4.4 4.1 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.8l6-.8z"/>',
  clock:
    '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.4V12l3.2 2"/>',
  book:
    '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H14a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>',
  moreV:
    '<circle cx="12" cy="5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none"/>',
  bell:
    '<path d="M18 9a6 6 0 1 0-12 0c0 5.6-2.4 7-2.4 7h16.8S18 14.6 18 9z"/><path d="M10.3 19.6a2 2 0 0 0 3.4 0"/>',
  undo:
    '<path d="M9 7 4.5 11.5 9 16"/><path d="M4.5 11.5H14a5.2 5.2 0 0 1 0 10.4h-2.6"/>',
  redo:
    '<path d="M15 7l4.5 4.5L15 16"/><path d="M19.5 11.5H10a5.2 5.2 0 0 0 0 10.4h2.6"/>',
  stop:
    '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  saveAll:
    '<path d="M6 3.5h8.5L19 8v9.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/><path d="M8.5 3.5v4h6v-4"/><path d="M8.5 18.5v-5h7v5"/><path d="M15.5 2.5h3.5L21 4.5v4"/>',
  code:
    '<path d="M9 8 5.2 12 9 16"/><path d="M15 8l3.8 4L15 16"/>',
  brake:
    '<path d="M12 3.5v8"/><path d="M6.3 6.6a8 8 0 1 0 11.4 0"/>',
  windowNew:
    '<rect x="3" y="4" width="18" height="16" rx="2.2"/><path d="M3 9h18"/><circle cx="6.4" cy="6.6" r=".8" fill="currentColor" stroke="none"/><circle cx="8.8" cy="6.6" r=".8" fill="currentColor" stroke="none"/>',
  target:
    '<circle cx="12" cy="12" r="8"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><circle cx="12" cy="12" r="2.2"/>',
  sort:
    '<path d="M7 4.5v14M3.6 15.1 7 18.5l3.4-3.4M17 19.5v-14M13.6 8.9 17 5.5l3.4 3.4"/>',
  cpu:
    '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/><path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3"/>',
  mail:
    '<rect x="3" y="5" width="18" height="14" rx="2.2"/><path d="M3.5 7 12 13l8.5-6"/>',
  send:
    '<path d="M20.5 3.5 10.8 13.2"/><path d="M20.5 3.5 14.2 20.5l-3.4-7.3-7.3-3.4z"/>'
};

const SIZE = 24;
const CLS = "ic";

export function iconSvg(name, opts){
  opts = opts || {};
  const body = BODY[name] || BODY.file;
  const size = opts.size || "1em";
  const sw = opts.stroke || 1.7;
  const extra = opts.cls ? " " + opts.cls : "";
  return '<svg class="' + CLS + extra + '" viewBox="0 0 ' + SIZE + " " + SIZE + '" width="' + size + '" height="' + size +
    '" fill="none" stroke="currentColor" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + body + "</svg>";
}

// A <span> carrying the svg — the shape the desktop's `mk(span, cls, …)` code
// wants, and the shape anything else can append.
export function iconEl(name, cls, opts){
  const s = document.createElement("span");
  s.className = "icWrap" + (cls ? " " + cls : "");
  s.innerHTML = iconSvg(name, opts);
  return s;
}

// Fill every element that asked for an icon with `data-icon="canvas"` (used by
// the static markup in index.html).
export function hydrateIcons(root){
  const scope = root || document;
  const list = scope.querySelectorAll("[data-icon]");
  for (const el of list) {
    if (el.dataset.iconDone === "1") continue;
    el.dataset.iconDone = "1";
    const svg = el.querySelector("svg");
    if (svg) svg.remove();
    el.insertAdjacentHTML("afterbegin", iconSvg(el.dataset.icon, { size: el.dataset.iconSize || "1em" }));
  }
}

export function hasIcon(name){ return !!BODY[name]; }

// A file `kind` (from kindOf()/langOf callers) as an icon name.
const KIND = { node: "editor", shell: "terminal", page: "browser", text: "file", image: "image", other: "file", dir: "folder" };
export function kindIcon(kind){ return KIND[kind] || "file"; }
