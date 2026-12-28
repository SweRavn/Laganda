// SPDX-License-Identifier: AGPL-3.0-only
// The look of the map's frame. Not in the pages' style sheet, which every
// first paint waits for, and not the library's own sheet (10 KB, mostly for
// controls we do not have): the few rules it needs, and ours. A sheet made by
// a script needs no exception in the CSP.
const SHEET = `
.place-map{position:relative;height:min(24rem,70vh);margin-top:.5rem;border:1px solid var(--ca-border);border-radius:var(--radius-lg);overflow:hidden;background:var(--ca-surface)}
.place-map p,.place-map-below p{margin:0;font-size:var(--text-sm)}
.place-map-canvas,.maplibregl-canvas-container{position:absolute;inset:0}
.maplibregl-map{overflow:hidden;-webkit-tap-highlight-color:transparent}
.maplibregl-canvas{position:absolute;left:0;top:0}
.maplibregl-canvas:focus-visible{outline:3px solid var(--ca-focus);outline-offset:-3px}
.maplibregl-interactive{cursor:grab;user-select:none}
.maplibregl-interactive:active{cursor:grabbing}
.place-map-pick .maplibregl-interactive{cursor:crosshair}
.maplibregl-canvas-container.maplibregl-touch-zoom-rotate,.maplibregl-canvas-container.maplibregl-touch-zoom-rotate .maplibregl-canvas{touch-action:pan-x pan-y}
.maplibregl-canvas-container.maplibregl-touch-drag-pan,.maplibregl-canvas-container.maplibregl-touch-drag-pan .maplibregl-canvas{touch-action:pinch-zoom}
.maplibregl-canvas-container.maplibregl-touch-zoom-rotate.maplibregl-touch-drag-pan,.maplibregl-canvas-container.maplibregl-touch-zoom-rotate.maplibregl-touch-drag-pan .maplibregl-canvas{touch-action:none}
.maplibregl-canvas-container.maplibregl-touch-drag-pan.maplibregl-cooperative-gestures,.maplibregl-canvas-container.maplibregl-touch-drag-pan.maplibregl-cooperative-gestures .maplibregl-canvas{touch-action:pan-x pan-y}
.maplibregl-control-container{display:none}
.maplibregl-marker{position:absolute;left:0;top:0;will-change:transform;pointer-events:none;color:var(--ca-accent)}
.maplibregl-marker svg{display:block;filter:drop-shadow(0 1px 2px rgb(0 0 0/.5))}
.maplibregl-cooperative-gesture-screen{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:1rem;text-align:center;background:rgb(0 0 0/.6);color:#fff;font-size:var(--text-lg);opacity:0;transition:opacity 1s ease 1s;pointer-events:none;z-index:1}
.maplibregl-cooperative-gesture-screen.maplibregl-show{opacity:1;transition:opacity .05s}
.maplibregl-cooperative-gesture-screen .maplibregl-mobile-message{display:none}
@media (hover:none),(pointer:coarse){.maplibregl-cooperative-gesture-screen .maplibregl-desktop-message{display:none}.maplibregl-cooperative-gesture-screen .maplibregl-mobile-message{display:block}}
.place-map-buttons{position:absolute;top:.5rem;right:.5rem;display:grid;gap:.25rem;z-index:2}
.place-map-buttons button{display:grid;place-items:center;width:2.75rem;height:2.75rem;border:1px solid var(--ca-border);border-radius:var(--radius-md);background:var(--ca-surface-raised);color:var(--ca-fg);cursor:pointer}
.place-map-buttons button:focus-visible{outline:3px solid var(--ca-focus);outline-offset:2px}
.place-map-cross{position:absolute;left:50%;top:50%;width:1.5rem;height:1.5rem;margin:-.75rem 0 0 -.75rem;pointer-events:none;color:var(--ca-fg);z-index:1}
.place-map .place-map-source{position:absolute;right:0;bottom:0;padding:.125rem .5rem;border-top-left-radius:var(--radius-md);background:var(--ca-surface-raised);color:var(--ca-fg);font-size:var(--text-xs);z-index:2}
.place-map-source a{color:inherit;text-decoration:underline}
.place-map-below{display:grid;gap:.5rem;margin-top:.5rem}
.place-map-actions{display:flex;flex-wrap:wrap;gap:.5rem}
`;

let adopted = false;
export function adoptMapStyles(): void {
  if (adopted) return;
  adopted = true;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(SHEET);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}
