// Voreinstellungen, gemeinsam für Oberfläche und Geometriekern. Maße in mm.
export const DEFAULTS = {
  mode: 'box',          // box Gießkasten, tray Wanne, shell Stützschale, multi mehrteiliges Silikon, direct Direktform, skin Haut, slip Gipsform, fixture Halterung, protect Schutzbox
  outline: 'adaptive',  // adaptive | rect | round | close (eng am Modell, nur Direktform und Haut)
  gap: 10, smooth: 12, wall: 2.4, detail: 110, safe: false, simplify: 0,
  planes: [{ angle: 0, offset: 0, tilt: 0 }],
  flange: 12, flangeT: 4, tol: 0.2, clamp: 'screw', screw: 4.4, spacing: 40, lock: 'pin', lockW: 4, lockD: 3, pinGap: 18, pry: true,
  channels: 'off', ribW: 8, ribD: 4, ribGap: 22, ribsH: false,
  base: 3, wings: true, fused: false, baseKeys: false, keyD: 5, pillars: false, frame: false,
  shellTop: 'open', shellRibs: false, skirt: false, slipFoot: false, protectDir: 'h',
  core: false, coreGap: 70, clear: false,
  funnel: 14, funnelX: 0, funnelY: 0, vents: true, pour: 'bottom',
  roto: false, rotoWall: 4, skin: 3, spare: 15, shrink: 0, clearance: 0.4, fixH: 20, fixHoles: true, fixGrip: true, splitZ: 50, bands: true,
  planter: false, planterCut: 90, planterWall: 4, drain: 8, hollow: false, hollowWall: 3, hollowOpen: true,
  plinth: false, plinthH: 5, plinthGrow: 3, plinthAngle: 60, seal: 0, sprue: false, sprueD: 8, sprueH: 15, nx: 1, ny: 1, pitch: 8,
  art: null, textOn: 'wall', textW: 40, textZ: 30, textAngle: 0, textDepth: 0.8, textRaised: true,
};
