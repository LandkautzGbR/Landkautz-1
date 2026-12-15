# Spardosen-Designer (Shopify-Theme-Abschnitt)

Kunden geben einen Namen ein, wählen Schrift, Haupt- und Buchstabenfarbe, Größe und Ausführung
(gedruckt oder STL-Dateien) und sehen die Namens-Spardose sofort in 3D. Aufgebaut wie der
Lithophanie-Designer (`lithophane-generator`).

## Dateien im Theme

| Datei | Zweck |
| --- | --- |
| `sections/spardosen-designer.liquid` | Abschnitt mit Einstellungen und Farb-Blöcken (Filamentfarben) |
| `assets/spardosen-designer.js` | Geometrie, 3D-Vorschau (Three.js aus `layout/theme.liquid`), Warenkorb, Werkstatt |
| `assets/spardosen-designer.css` | Gestaltung |
| `templates/page.spardose.json` | Seitenvorlage mit dem Abschnitt |

Die Schriften (Lilita One, Luckiest Guy, Titan One, Fredoka, Bowlby One – alle OFL/Apache) liegen
in den Shopify-Dateien als `spardose-*.ttf` und werden vom eigenen Shop geladen (kein Google-Abruf).

## Bestellung

Der Warenkorb-Artikel bekommt die Eigenschaften `Name`, `Schrift`, `Hauptfarbe`, `Buchstabenfarbe`,
`Maße` und den versteckten `_Design-Code`.

## Werkstatt (STL erzeugen)

Im Theme-Editor oder als Kunde mit dem Tag `werkstatt` erscheint unter dem Designer die Werkstatt:
Design-Code aus der Bestellung einfügen → „Code übernehmen“ → „STL herunterladen“.
Es entstehen drei Dateien:

- `…-korpus.stl` – hohler Korpus, Rückseite liegt auf dem Druckbett, keine Stützen nötig
  (Hohlraum schließt vorne mit 45°-Dach). Münzschlitz oben (3,6 × 30 mm, passt für 2 €).
- `…-buchstaben.stl` – Buchstaben (2 mm), liegen exakt auf der Vorderseite.
- `…-deckel.stl` – Schraubdeckel mit Rändelkopf, Kopf nach unten drucken.

Drucken mit einer Farbe + Farbwechsel: Korpus und Buchstaben als *ein* Objekt laden
(Bambu/Orca: „als ein Objekt mit mehreren Teilen laden“ → Ja) und bei der angezeigten Höhe
(= Tiefe des Korpus) einen Farbwechsel einfügen. Mit AMS den Buchstaben-Teil der zweiten Farbe zuweisen.

Gewinde: Steigung 3 mm, Trapezprofil mit ~45°-Flanken, 0,45 mm Spiel radial. Der Deckel sitzt an
der Stelle mit dem meisten Platz im Inneren; Ø bis 32 mm, damit auch 2-€-Münzen herausfallen.

Die Teile bestehen aus überlappenden, jeweils geschlossenen Hüllen; Slicer vereinigen sie beim Slicen.
