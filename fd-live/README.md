# Tanktag live til FEM-Design

Et lille hjælpeprogram ved siden af Tanktag. Tanktag virker præcis som før, også uden dette program. `index.html` har kun et par linjer, der henter panelet igen efter en genindlæsning (se nedenfor).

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

Dobbeltklik på `start-fd-live.bat`, eller kør `py fd_live.py` i denne mappe. FEM-Design starter, og browseren åbner siden `http://127.0.0.1:8765`.

### Direkte fra Tanktag

1. Træk knappen *Live til FEM-Design* fra siden `http://127.0.0.1:8765` op i bogmærkelinjen (én gang).
2. Åbn Tanktag som normalt, og klik på bogmærket. Panelet kommer nederst til højre og sender den aktuelle model med det samme.
3. Ret i Tanktag. Panelet viser, hvornår modellen er sendt, og hvornår FEM-Design har åbnet den. Kan modellen ikke dannes (fx en fejl i parametrene), står fejlen i panelet, og intet sendes.

Panelet bruger kun Tanktags egne funktioner (`TankApp.params()` og `TankApp.buildXml()`) og ændrer ikke noget i siden.

**Genindlæsning.** Genindlæser du siden, fx for at få nye rettelser i Tanktag, kommer panelet af sig selv igen, så længe `fd_live.py` kører; bogmærket skal ikke trykkes igen. Har FEM-Design allerede den model, siden viser, sendes den ikke igen (og der spørges ikke om at gemme); er parametrene ændret, sendes den nye model som ved enhver anden ændring. Lukkes panelet med ×, kommer det ikke igen før næste klik på bogmærket. Kører programmet ikke, sker der intet. Varianterne under *Varianter* forsvinder stadig ved genindlæsning. Spørger browseren, om siden må tilgå enheder på dit lokale netværk, så svar ja: det er dette program på din egen pc. Programmet lytter kun på din egen pc (127.0.0.1).

### Gem den åbne model

Hver ny model erstatter den, der er åben i FEM-Design, og ændringer, du har lavet i hånden, forsvinder. Panelet har derfor to muligheder for at gemme den først. Ingen af dem er slået til af sig selv:

- *Gem den åbne model, før en ny åbnes*: når fluebenet er sat, gemmes modellen i FEM-Design som `foer-genindlaesning_<dato>_<tid>.str`, lige før den nye åbnes. Kan den ikke gemmes, åbnes den nye ikke, og panelet siger det. Valget huskes i browseren.
- *Gem åben model nu*: gemmer modellen som `gemt_<dato>_<tid>.str` med det samme.

Med fluebenet *Spørg, om der skal gemmes, før en ny åbnes* (sat som standard) kommer der i stedet et lille vindue, før en ny model sendes: *Gem og send*, *Send uden at gemme* eller *Annuller*. Det gælder også den automatiske afsendelse og *Kør alle* under Varianter. Der er højst ét vindue ad gangen, og mens det står, sendes der intet. *Annuller* sender ikke den aktuelle model, men næste ændring spørger igen. Fjernes fluebenet, sendes der uden at spørge. Er *Gem den åbne model, før en ny åbnes* sat, gemmes der altid, og der spørges ikke (fluebenet for at spørge er så gråt). Der spørges ikke, før programmet har åbnet den første model, for så er der intet i FEM-Design at miste, og heller ikke, hvis modellen ikke kan dannes. Begge flueben huskes i browseren.

Filerne lægges i `Dokumenter\Tanktag live\gemte modeller`. Brug `--gem-mappe "D:\sti"` for en anden mappe (huskes). Alle kopier beholdes; sæt `"gem_antal": 20` i `fd_live.json` for kun at beholde de 20 nyeste. Kopierne har FEM-Designs resultater med, hvis modellen var regnet.

### Fra en mappe

- `--vaelg-mappe` vælger mappen i en dialog, og `--mappe "D:\sti"` sætter den direkte. Valget gemmes i `fd_live.json` ved siden af programmet. `--ingen-mappe` holder op med at overvåge.
- Få browseren til at gemme i mappen: slå *Spørg, hvor hver fil skal gemmes* til i Chrome/Edge, eller sæt browserens downloadmappe til den.
- Filer, der allerede ligger i mappen, når programmet starter, åbnes ikke. En fil åbnes først, når den har været uændret i et sekund, så en download, der stadig skrives, ikke åbnes halvt. Kommer der flere filer på én gang, åbnes kun den nyeste.

### Øvrigt

- Programmet bruger den nyeste FEM-Design under `C:\Program Files\StruSoft`. Brug `--fd "C:\...\FEM-Design 25\fd3dstruct.exe"` for en bestemt version (gemmes også). `--port` skifter porten 8765.
- Modellen gemmes i `%LOCALAPPDATA%\TanktagLive` og åbnes derfra, så FEM-Design ikke låser dine egne filer. De sidste 5 gemmes.
- Kommer der flere modeller, mens FEM-Design er i gang med at åbne, åbnes kun den nyeste bagefter.
- Stop med Ctrl+C i konsolvinduet. FEM-Design bliver åben, men forbindelsen slippes.

## Valgfrit: beregning, nøgletal og varianter

Panelet har to ekstra dele, der kun findes, når `beregning.py` ligger ved siden af programmet. De fjernes helt ved at slette `beregning.py` (panelet skjuler dem så selv).

**Beregn efter indlæsning** (slået fra, til det sættes): efter hver indlæsning regner FEM-Design lasttilfælde og -kombinationer, stabilitetsanalyse af brudkombinationerne (1 egenform) og stålkontrol af stængerne. Derefter viser panelet nøgletallene. Beregningen kræver, at modellen har lastkombinationer (fanen Kombinationer i Tanktag); ellers regnes kun lasttilfældene.

**Varianter**: indstil Tanktag, skriv et navn, og tryk *Gem variant*. Gentag for de varianter, du vil sammenligne, og tryk *Kør alle*. De åbnes og regnes efter hinanden, og panelet viser en tabel med nøgletallene, som *Kopiér tabel* lægger på udklipsholderen til Excel. Varianterne ligger kun i panelet og forsvinder, når siden lukkes. FEM-Design viser bagefter den sidste variant.

### Nøgletallene kommer fra lister, du selv gemmer i FEM-Design

FEM-Design skriver resultattabeller ud fra *.bsc*-filer (listedefinitioner), som laves i FEM-Design. Gør det én gang i en beregnet model: åbn listen, vælg kolonner og kombinationer, og gem den som batch-fil (*.bsc*) i mappen `fd-live/lister`:

| Fil | Liste i FEM-Design | Nøgletal |
|---|---|---|
| `lister/alfa_cr.bsc` | Stabilitet, kritiske parametre | mindste værdi i kolonnen med »critical« i navnet |
| `lister/flytning.bsc` | Knudeflytninger, lastkombinationer | numerisk største værdi i kolonnen »e« |
| `lister/udnyttelse.bsc` | Ståldimensionering, stang, udnyttelse, lastkombinationer | største værdi i kolonnen med »max« i navnet |

Mangler en fil, står der »mangler …« i panelet, og de øvrige nøgletal vises stadig. Hvilke lister, kolonner og mål der bruges, kan ændres i `fd_live.json` under `"beregning"`, fx:

```json
"beregning": {
  "stabilitet": true, "stab_former": 1, "staalkontrol": true,
  "noegletal": [
    {"navn": "α_cr", "bsc": "lister/alfa_cr.bsc", "kolonne": "critical", "maal": "min", "enhed": ""},
    {"navn": "Maks. flytning", "bsc": "lister/flytning.bsc", "kolonne": "e", "maal": "maxabs", "enhed": "mm"}
  ]
}
```

`kolonne` er kolonnens overskrift i listen (et felt, der er lig med teksten, ellers det første, der indeholder den), og `maal` er `max`, `min` eller `maxabs`. Panelet viser også rækkens første felt (fx knuden eller stangen). Den udskrevne liste ligger i `%LOCALAPPDATA%\TanktagLive\lister`, hvis du vil se, hvad FEM-Design skrev.

Beregningen er ikke afprøvet mod rigtig FEM-Design endnu. Ser et nøgletal forkert ud, så kig i den udskrevne liste, og ret `kolonne` i `fd_live.json`.

## Begrænsninger

- **Hele modellen genindlæses.** FEM-Design API'et kan ikke rette enkelte elementer i en åben model, kun åbne en ny. Resultater skal derfor regnes igen, og visningsindstillinger nulstilles sandsynligvis.
- **Programmet skal selv starte FEM-Design.** Forbindelsen er en pipe, som FEM-Design får ved opstart (`/p`). Det kan ikke kobles på et FEM-Design-vindue, du har åbnet på normal vis.
- Ændringer, du laver i hånden i FEM-Design, overskrives ved næste model, medmindre du har bedt panelet om at gemme den først (se *Gem den åbne model*).
- Lukker du FEM-Design-vinduet, stopper programmet og skal startes igen.
- Kun Windows. API'et er open source fra StruSoft uden garanteret support.

## Test

`python -m unittest test_fd_live` tester mappeovervågningen, forbindelsen fra Tanktag og læsningen af listerne uden FEM-Design.
