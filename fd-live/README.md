# Tanktag live til FEM-Design

Et lille hjælpeprogram ved siden af Tanktag. Det ændrer ikke noget i `index.html`, og Tanktag virker præcis som før, også uden dette program.

Programmet starter FEM-Design og holder øje med en mappe, du selv vælger. Hver gang der kommer en ny eller ændret `.struxml`-fil i mappen, åbner det filen i det FEM-Design-vindue, programmet har startet. Arbejdsgangen bliver: ret i Tanktag, tryk *Hent til FEM-Design*, gem i mappen, og modellen står i FEM-Design et øjeblik efter.

## Installation (Windows, én gang)

1. Installér Python 3.8 eller nyere fra python.org (med *py launcher*).
2. Installér StruSofts FEM-Design API og pywin32:

   ```
   py -m pip install FEM-Design pywin32
   ```

## Brug

Dobbeltklik på `start-fd-live.bat`, eller kør `py fd_live.py` i denne mappe.

- Første gang åbner en dialog, hvor du vælger mappen, der skal overvåges. Valget gemmes i `fd_live.json` ved siden af programmet.
- `--vaelg-mappe` vælger en ny mappe, og `--mappe "D:\sti"` sætter den direkte.
- Programmet bruger den nyeste FEM-Design under `C:\Program Files\StruSoft`. Brug `--fd "C:\...\FEM-Design 24\fd3dstruct.exe"` for en bestemt version (gemmes også).
- Få browseren til at gemme i mappen: slå *Spørg, hvor hver fil skal gemmes* til i Chrome/Edge, eller sæt browserens downloadmappe til den.
- Stop med Ctrl+C i konsolvinduet. FEM-Design bliver åben, men forbindelsen slippes.

Filer, der allerede ligger i mappen, når programmet starter, åbnes ikke. En fil åbnes først, når den har været uændret i et sekund, så en download, der stadig skrives, ikke åbnes halvt. Kommer der flere filer på én gang, åbnes kun den nyeste. Filen kopieres til `%LOCALAPPDATA%\TanktagLive` og åbnes derfra, så FEM-Design ikke låser filen i din mappe. De sidste 5 kopier gemmes.

## Begrænsninger

- **Hele modellen genindlæses.** FEM-Design API'et kan ikke rette enkelte elementer i en åben model, kun åbne en ny. Resultater skal derfor regnes igen, og visningsindstillinger nulstilles sandsynligvis.
- **Programmet skal selv starte FEM-Design.** Forbindelsen er en pipe, som FEM-Design får ved opstart (`/p`). Det kan ikke kobles på et FEM-Design-vindue, du har åbnet på normal vis.
- Ændringer, du laver i hånden i FEM-Design, overskrives ved næste fil. Gem modellen under et andet navn, hvis du vil beholde dem.
- Lukker du FEM-Design-vinduet, stopper programmet og skal startes igen.
- Kun Windows. API'et er open source fra StruSoft uden garanteret support.

## Test

`python -m unittest test_fd_live` tester mappeovervågningen uden FEM-Design.
