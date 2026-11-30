# Fadenbilder

Android-App zum Entwerfen und Fädeln von Fadenbildern (String Art).

- Foto wählen, im Kreis zuschneiden, Kontrast/Helligkeit anpassen
- Durchmesser, Nägelzahl, Fadendicke und max. Fäden einstellen – mit Vorschlägen
- Berechnung der Nagelreihenfolge mit realistischer Vorschau, Garnlänge und Fädelzeit
- Fädel-Modus: zeigt Schritt für Schritt „von Nagel → zu Nagel“, merkt sich den Fortschritt, liest auf Wunsch vor
- Export: Nagel-Vorlage als SVG (im Maßstab 1:1), Schrittliste als TXT, Sicherung als JSON

## Installieren & Updates

Jeder Push auf `main` baut über GitHub Actions eine signierte APK und legt ein Release `v1.0.<Build>` an.
Die APK aus dem neuesten Release herunterladen und öffnen. Spätere Versionen installieren sich über die vorhandene App, Projekte bleiben erhalten.

Die Haupt-/Nebenversion steht in `version.txt`, die letzte Stelle ist die Build-Nummer.

## Aufbau

- `app/src/main/assets/index.html` – die komplette App (HTML/JS), läuft auch im Browser
- `app/src/main/java/.../MainActivity.java` – WebView-Hülle mit Brücke für Dateien, Vorlesen, Bildschirm-an, Links
- `signing/` – Signaturschlüssel (nur in diesem privaten Repo). Falls Secrets `KEYSTORE_B64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` gesetzt sind, werden diese verwendet – dann muss es derselbe Schlüssel sein, sonst lassen sich Updates nicht installieren.
