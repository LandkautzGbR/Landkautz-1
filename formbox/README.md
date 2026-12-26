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
| Gießkasten | Offener Kasten um das Modell (Umriss folgt dem Modell, Rechteck oder rund) mit Grundplatte |
| Stützschale | Folgt dem Modell in 3D, mit Trichter und Entlüftung, spart am meisten Silikon |
| Direktform | Die Druckteile sind selbst die Form, ohne Silikon |

Dazu: bis zu 6 Trennebenen, Flansche mit Zapfen und Schrauben oder gedruckten Klammern, Rippen, Hinterschnitt-Prüfung,
Rechner für Silikon und Gießmaterial. Import: STL, OBJ, 3MF. Export: STL je Teil oder alles als ZIP.

## Aufbau

- `geometry.js` – Geometriekern (manifold-3d für Boolesche Operationen, Abstandsfeld für die Schale)
- `worker.js` – rechnet im Hintergrund
- `app.js`, `index.html`, `style.css` – Oberfläche und 3D-Ansicht
- `vendor/` – three.js, fflate (in three.js enthalten), manifold-3d, Schrift Familjen Grotesk; Lizenzen liegen dabei

Test: `npm test`. Prüft für alle Verfahren, dass die Teile geschlossen sind und sich nicht überschneiden.
Schneller auf mehrere Prozesse verteilt: `node test/geometry.test.js 1/3`, `2/3`, `3/3`.

## Grenzen

- Maße und Passungen sind gerechnet, noch nicht im Probedruck geprüft.
- Mehrteilige Silikonformen (Silikonhälften mit Passmarken) und innere Kerne fehlen.
