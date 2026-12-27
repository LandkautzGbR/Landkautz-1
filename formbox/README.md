# Formbox

Generator für 3D-druckbare Gießformen, läuft komplett im Browser. Modelle werden nicht hochgeladen.

## Starten

    cd formbox
    python3 -m http.server 8080

Dann http://localhost:8080 öffnen. Direkt per Doppelklick geht es nicht, weil Browser Module von `file://` blockieren.
Zum Veröffentlichen den Ordner auf einen beliebigen statischen Webspace legen (`test/` wird nicht gebraucht).

## Verfahren

| Verfahren | Ergebnis |
| --- | --- |
| Gießkasten | Offener Kasten um das Modell mit Grundplatte, auf Wunsch mit Kern für Gefäße |
| Wanne | Ein Teil mit fest gedrucktem Modell |
| Stützschale | Folgt dem Modell in 3D, mit offenen Kaminen oder Trichter, auf Wunsch mit Versteifungsrippen |
| Silikon mehrteilig | Kasten, Grundplatte und druckbare Platzhalter, mit Passmarken im Silikon |
| Direktform | Druckteile sind selbst die Form; Hinterschnitte lassen sich automatisch entfernen |
| Haut | Außenform und Kern für dünne Häute (Masken) |
| Gipsform | Zwei Gießkästen für eine Gipsform (Schlickerguss), mit Schwindungsausgleich |
| Halterung | Aufnahme zum Bemalen, Löten, Bedrucken |
| Schutzbox | Zweiteilige Box mit Falz und Rillen für Gummibänder |

Dazu: bis zu 6 Trennebenen, Zapfen oder umlaufende Dichtleiste entlang der Kontur, Schrauben oder gedruckte Klammern, Rippen (auch eigene und waagerechte),
Stützen gegen Luftfallen, Abdichtung zur Platte, Haltestifte, Stützkasten, Text und Logo, Raster, Aushöhlen, Pflanzgefäß,
Sockel, Angussstange, Auffüllen nach unten, Rechner (auch für Rotationsguss). Import: STL, OBJ, 3MF, PLY, GLB. Export: STL je Teil oder alles als ZIP.

## Aufbau

- `geometry.js` – Geometriekern (manifold-3d für Boolesche Operationen, Abstandsfeld für die Schale)
- `settings.js` – Voreinstellungen
- `worker.js` – rechnet im Hintergrund
- `app.js`, `index.html`, `style.css` – Oberfläche und 3D-Ansicht
- `vendor/` – three.js, fflate (in three.js enthalten), manifold-3d, Schrift Familjen Grotesk; Lizenzen liegen dabei

Test: `npm test`. Prüft für alle Verfahren, dass die Teile geschlossen sind und sich nicht überschneiden.
Einzelne Fälle: `NUR=Haut node test/geometry.test.js`, mit `V=1` samt Maßen aller Körper.

## Grenzen

- Maße und Passungen sind gerechnet, noch nicht im Probedruck geprüft.
- Trennebenen sind eben. Neigen lassen sie sich bei Direktform, Haut und senkrecht geteilter Schutzbox. Gebogene Trennflächen gibt es nicht.
- Gipsformen haben zwei Hälften, auf Wunsch dazu einen Fuß; Hinterschnitte entfernt das Programm nur bei genau einer Trennebene.
- Schalen, Kerne und Häute entstehen auf einem Voxelgitter: der Detailgrad bestimmt, wie fein sie dem Modell folgen.
