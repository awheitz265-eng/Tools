# Wetterereignisse – Stand 30.11.2026

Niederschlagsart und Begleitereignisse werden getrennt verarbeitet. Die gemeinsame
Beschreibung in `js/weather.js` wird von Stundentabelle, Tageskarten und Animation
verwendet. Die Schlussübersicht enthält auch kurze Schnee-, Eis- und Frostphasen.

## Daten und Entscheidungsregeln

- Open-Meteo: Original-Wettercode erhalten; Schnee 71/73/75/77/85/86,
  gefrierender Niesel/Regen 56/57/66/67, Gewitter 95/96/97/99, Hagel 96/99.
  Die zusätzlichen Mengenfelder `snowfall` (cm) und `rain` (mm) werden abgefragt.
  Bei HTTP 400 wird die Basisabfrage ohne diese Zusatzfelder versucht.
- MET Norway: `symbol_code` erhält Schnee, Schneeregen und Gewitter auch kombiniert.
  Die Art wird wie die Niederschlagsmenge auf das Ende des Stundenintervalls verschoben.
- Bright Sky: `condition` erhält Schnee, Schneeregen und Hagel; `icon` unterstützt Nebel.
  Nicht unterstützte Ereignisse bleiben unbekannt.
- Die Niederschlagsart folgt den gewichteten expliziten Angaben. Gleich starke
  widersprüchliche Arten bleiben unbekannt: eine Meinungsverschiedenheit ist kein
  Nachweis für Schneeregen. Ohne explizite Angaben gilt die bisherige
  Temperatur-Faustregel, jetzt sichtbar als «geschätzt».
- Gewitter, Hagel und gefrierender Niederschlag: Hinweis ab 30 % des Gewichts
  der Quellen mit passenden Angaben. Nebel: ab 50 %. Das sind gesetzte Schwellen,
  keine kalibrierten Wahrscheinlichkeiten. Quellenabdeckung steht am Wetterfeld.
- `null` bedeutet unbekannt. Fehlende Mengen werden als Strich bzw. als lückenhaft
  gezeigt; fehlende Ereignisangaben werden nicht als Gegenstimme gewertet.
- Die Glatteis-Heuristik meldet gemeldeten gefrierenden Niederschlag oder Frost
  zusammen mit Regen/Schneeregen innerhalb der letzten drei Stunden der Prognose.
  Sie kennt keine tatsächliche Strassentemperatur, Restnässe oder Streuung. Frost
  allein erzeugt keinen Glatteishinweis; kein Hinweis ist keine Entwarnung.
- Die bestehende Konfidenz bewertet weiterhin Temperatur und Nass/Trocken.
  Ereigniswahrscheinlichkeiten und Trefferquoten für Schnee/Eis/Gewitter sind damit
  nicht bestimmt. Die bisherige Lernfunktion bleibt unverändert.

## Darstellung

- Schnee: Flocken; Schneeregen: Flocken und Tropfen; Hagel: fallende und abprallende
  Körner; Frost/Eisrisiko: dezente Reflexe mit ausdrücklicher Beschriftung.
- Gewitter erzeugt keine zusätzliche Niederschlagsmenge und keinen Regen ohne
  entsprechende Niederschlagsart. Schneegewitter bleiben Schnee mit Blitzen.
- Die Szene ist symbolisch; der weisse Boden ist keine berechnete Schneedecke.
- Kurze Ereignisse bleiben sichtbar. Begleiteffekte werden nur in der zugehörigen
  beschrifteten Stunde gezeichnet, auch während weicher Wetterübergänge.
- Zeitfenster sind zusammenhängende Stundenintervalle. 12:00 als Datenzeitpunkt
  bezeichnet Niederschlag von 11–12 Uhr; Temperatur/Wind gelten am Intervallende.
  Unterbrechungen bleiben in Hinweisen getrennt. Im kompakten Schlussbild werden
  mehrere Phasen als Anzahl und Dauer zusammengefasst; Einzelzeiten stehen in der Liste.
- Die Spalte «Niederschlagsrisiko» bezeichnet ausschliesslich Niederschlag.

## Prüfung

Alle 43 Tests mit `node --test tests/*.test.mjs` bestanden. Geprüft sind bestehende Funktionen sowie die neuen Fälle:
Schnee bei Plusgraden, gefrierender Regen bei Frost, trockenes Gewitter,
Schneegewitter, Hagel, Schneeregen, unbekannte Codes, widersprüchliche Quellen,
unterbrochene Phasen, Quellenadapter und Rückfall ohne optionale Zusatzfelder.

Zusätzlich wurde die komplette Oberfläche mit kontrollierten Offline-Testdaten in
Chromium bei 390×844, 768×900 und 1024×1366 geprüft: acht Wetterlagen, Stundentabelle,
Schlussbild, keine JavaScript-Fehler und kein Überlaufen der Seite. Canvas-Bilder
wurden visuell kontrolliert. Dies ersetzt keinen Test auf einem echten Fold/iPad.

Optionaler reproduzierbarer Browsertest (Playwright separat installieren):

```bash
node tests/browser.check.cjs
# Bei eigener Chromium-Installation:
CHROMIUM_EXECUTABLE_PATH=/pfad/zu/chromium node tests/browser.check.cjs
```

Der Test startet selbst einen lokalen Webserver. Er blockiert externe Datenabrufe,
verwendet synthetische Testdaten und speichert Screenshots im temporären Verzeichnis
(oder in `WEATHER_SCREENSHOTS`, wenn gesetzt). Keine Testdaten gelangen in die App.

Live-Abfrage für Riehen am 30.11.2026: 10 von 13 Quellen lieferten Daten.
ICON, ECMWF und KNMI antworteten bei diesem Abruf mit HTTP 429. Neuschneemengen
lagen von den acht erfolgreichen Open-Meteo-Modellen vor; MET Norway und Bright
Sky liefern in diesem Adapter keine Schneemengen in cm. Dies prüft Verfügbarkeit
an diesem Ort und Zeitpunkt, nicht die meteorologische Prognosegüte.

## Referenzen

- [Open-Meteo: Variablen und Wettercodes](https://open-meteo.com/en/docs)
- [MET Norway: Datenmodell und Zeitintervalle](https://docs.api.met.no/doc/locationforecast/datamodel.html)
- [Bright Sky: API](https://brightsky.dev/docs/)

Es werden keine amtlichen Warnungen abgerufen. Eine belastbare Strassenzustands-
oder Glatteisvorhersage würde zusätzliche Daten und eine eigene Validierung benötigen.
