# Raumwerk

Android-App zum Planen einer Wohnung oder eines Hauses in 3D.

- **Grundriss:** Räume als Rechteck anlegen oder Ecke für Ecke zeichnen (auch L-Formen), Ecken ziehen, Maße eingeben. Gemeinsame Wände werden automatisch zusammengelegt.
- **Grundriss aus Bild:** Foto, Scan oder Exposé-Bild wählen – Wände, Räume, Türen und Fenster werden auf dem Gerät erkannt (`recog.js`: Schwelle, Strichstärke per Distanztransformation, dünne Linien wie Text/Maßketten/Möbel herausfiltern, Tür- und Fensterlücken schließen, Räume als Flächen, Kanten auf Wandmitte, gemeinsame Wände ausrichten, Lücken → Türen/Fenster, Türbögen → Haustür, schiefe Fotos werden gerade gerichtet). Maßstab über die Gesamtbreite; optional liest Claude (eigener Anthropic-API-Schlüssel) Raumnamen und Maße. Das Bild bleibt als Vorlage unter dem Plan.
- **Türen & Fenster:** auf eine Wand tippen, Breite/Höhe/Brüstung einstellen, an der Wand entlang verschieben.
- **3D:** Modell drehen und zoomen oder mit dem Joystick durch die Räume laufen (Wände bremsen, Türen sind offen).
- **Möbel:** Katalog mit über 20 Möbeln in echten Maßen, Farbe, Drehung, Höhe über Boden.
- **Aus dem Internet:** freie Bilder suchen (Openverse) oder Produktseiten/Bilder aus Browser und Shop-Apps per *Teilen → Raumwerk* schicken. Foto wird freigestellt, Name und – wenn angegeben – Maße werden übernommen.
- Alles wird auf dem Gerät gespeichert, mit Rückgängig sowie Export/Import als Datei.

## Installieren & Updates

Jeder Push auf `main` baut über GitHub Actions eine signierte APK und legt ein Release `v2.0.<Build>` an. Die App meldet neue Versionen selbst.

Signiert wird mit dem Schlüssel aus den Repository-Secrets `KEYSTORE_B64` und `KEYSTORE_PASSWORD` (Alias `raumwerk`). Ohne diese Secrets bricht der Build mit einer Meldung ab. Der Schlüssel darf sich nie ändern, sonst lassen sich Updates nicht über die installierte App installieren.

## Aufbau

- `app/src/main/assets/index.html` – die komplette App (HTML/JS, eigener WebGL-Renderer, keine externen Bibliotheken); läuft auch im Browser
- `app/src/main/java/.../MainActivity.java` – WebView-Hülle: Teilen-Empfang, Webseiten/Bilder laden, Dateien speichern, Links öffnen
