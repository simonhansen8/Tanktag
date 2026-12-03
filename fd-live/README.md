# Tanktag live til FEM-Design

Et lille hjælpeprogram ved siden af Tanktag. Det ændrer ikke noget i `index.html`, og Tanktag virker præcis som før, også uden dette program.

Programmet starter FEM-Design og åbner Tanktag-modellen i det FEM-Design-vindue, programmet har startet, på to måder:

- **Direkte fra Tanktag (anbefalet).** Et bogmærke lægger et lille panel ind i den åbne Tanktag-side. Med *Send automatisk ved ændringer* sendes modellen til FEM-Design halvandet sekund efter hver ændring; ellers med *Send nu*. Der skal ikke hentes eller gemmes nogen fil.
- **Fra en mappe, du selv vælger.** Hver ny eller ændret `.struxml`-fil i mappen åbnes, fx når du trykker *Hent til FEM-Design* og gemmer i mappen.

## Installation (Windows, én gang)

1. Installér Python 3.8 eller nyere fra python.org (med *py launcher*).
2. Installér StruSofts FEM-Design API og pywin32:

   ```
   py -m pip install FEM-Design pywin32
   ```

## Brug

Dobbeltklik på `start-fd-live.bat`, eller kør `py fd_live.py` i denne mappe. FEM-Design starter, og browseren åbner Tanktag med panelet.

### Direkte fra Tanktag (ét klik)

`start-fd-live.bat` åbner Tanktag i browseren på `http://127.0.0.1:8765/tanktag` med panelet slået til. Det er `index.html` fra mappen over `fd-live`, som den ligger; programmet sætter kun panelets script ind, når siden vises, og filen på disken ændres ikke. Brug `--tanktag "D:\sti\index.html"` for en anden kopi (huskes).

Panelet ligger nederst til højre og sender den aktuelle model med det samme. Med *Send automatisk ved ændringer* sendes modellen halvandet sekund efter hver ændring; ellers med *Send nu*. Panelet viser, hvornår modellen er sendt, og hvornår FEM-Design har åbnet den. Kan modellen ikke dannes (fx en fejl i parametrene), står fejlen i panelet, og intet sendes.

Tanktag gemmer indstillingerne i browseren for hver adresse for sig, så første gang på `127.0.0.1:8765` står startværdierne. Flyt dit projekt over med *Gem projekt* i din sædvanlige Tanktag og *Indlæs fil* her. Derefter huskes det på denne adresse.

### Med bogmærke i din sædvanlige Tanktag

Vil du hellere bruge Tanktag, som du plejer, så start med `--hjaelp-side`, træk knappen *Live til FEM-Design* op i bogmærkelinjen (én gang), og klik på den i Tanktag. Spørger browseren, om siden må tilgå enheder på dit lokale netværk, så svar ja: det er dette program på din egen pc. Programmet lytter kun på din egen pc (127.0.0.1).

Panelet bruger kun Tanktags egne funktioner (`TankApp.params()` og `TankApp.buildXml()`) og ændrer ikke noget i siden; lukkes det med ×, er det væk.

### Fra en mappe

- `--vaelg-mappe` vælger mappen i en dialog, og `--mappe "D:\sti"` sætter den direkte. Valget gemmes i `fd_live.json` ved siden af programmet. `--ingen-mappe` holder op med at overvåge.
- Få browseren til at gemme i mappen: slå *Spørg, hvor hver fil skal gemmes* til i Chrome/Edge, eller sæt browserens downloadmappe til den.
- Filer, der allerede ligger i mappen, når programmet starter, åbnes ikke. En fil åbnes først, når den har været uændret i et sekund, så en download, der stadig skrives, ikke åbnes halvt. Kommer der flere filer på én gang, åbnes kun den nyeste.

### Øvrigt

- Programmet bruger den nyeste FEM-Design under `C:\Program Files\StruSoft`. Brug `--fd "C:\...\FEM-Design 25\fd3dstruct.exe"` for en bestemt version (gemmes også). `--port` skifter porten 8765.
- Modellen gemmes i `%LOCALAPPDATA%\TanktagLive` og åbnes derfra, så FEM-Design ikke låser dine egne filer. De sidste 5 gemmes.
- Kommer der flere modeller, mens FEM-Design er i gang med at åbne, åbnes kun den nyeste bagefter.
- Stop med Ctrl+C i konsolvinduet. FEM-Design bliver åben, men forbindelsen slippes.

## Begrænsninger

- **Hele modellen genindlæses.** FEM-Design API'et kan ikke rette enkelte elementer i en åben model, kun åbne en ny. Resultater skal derfor regnes igen, og visningsindstillinger nulstilles sandsynligvis.
- **Programmet skal selv starte FEM-Design.** Forbindelsen er en pipe, som FEM-Design får ved opstart (`/p`). Det kan ikke kobles på et FEM-Design-vindue, du har åbnet på normal vis.
- Ændringer, du laver i hånden i FEM-Design, overskrives ved næste fil. Gem modellen under et andet navn, hvis du vil beholde dem.
- Lukker du FEM-Design-vinduet, stopper programmet og skal startes igen.
- Kun Windows. API'et er open source fra StruSoft uden garanteret support.

## Test

`python -m unittest test_fd_live` tester mappeovervågningen og forbindelsen fra Tanktag uden FEM-Design.
