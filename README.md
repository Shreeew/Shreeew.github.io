# Shreeew.github.io

Porteføljesiden min: **https://sanderbraastad.no** (også https://shreeew.github.io, som sender videre)

Siden er ren HTML/CSS/JS uten byggesteg, så den kan redigeres rett fra iPaden på github.com eller i Codespaces.

## Hvordan prosjekter havner på siden

| Kilde | Hvordan | Fil |
|---|---|---|
| **Ukesprosjekter / egne repoer** | Legg til GitHub-topic `portfolio` på repoet (tannhjulet ved "About"). Andre topics blir merkelapper og styrer filtrene (`ml`, `forskning`, `llm`, `app`, `web`, `mlops` ...). Repo-beskrivelsen blir teksten, og "Website"-feltet blir demo-knappen. | `data/repos.json` (auto) |
| **Daily builds** | Hentes fra `index.json` i [daily-builds](https://github.com/Shreeew/daily-builds). | `data/daily.json` (auto) |
| **Håndplukkede** | Rediger for hånd, vises alltid øverst. Fint for masteroppgaven eller prosjekter som ikke er egne repoer. | `data/utvalgte.json` |
| **Om meg** | Navn, intro og lenker. | `data/profil.json` |

GitHub Actions (`.github/workflows/deploy.yml`) henter dataene og publiserer siden ved hver push, hver 6. time, og når du trykker "Run workflow".

## Oppsett (én gang)
1. Repoet må være **offentlig** (GitHub Pages er gratis bare for offentlige repoer).
2. Settings → Pages → Source: **GitHub Actions**.
3. Actions → "Bygg og publiser porteføljen" → Run workflow.
4. Eget domene: Settings → Pages → Custom domain: `sanderbraastad.no`, og huk av Enforce HTTPS når sertifikatet er klart. DNS hos registraren: A-poster for `@` til 185.199.108.153, 185.199.109.153, 185.199.110.153 og 185.199.111.153, og CNAME for `www` til `shreeew.github.io`. Når Pages publiseres med GitHub Actions, er det innstillingen i Settings som gjelder. `CNAME`-filen er med for ordens skyld.

## Kjøre lokalt
```bash
python scripts/hent_data.py      # valgfritt: oppdater data/
python -m http.server 8000       # åpne http://localhost:8000
```
