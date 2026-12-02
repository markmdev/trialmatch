# TrialMatch

TrialMatch pre-screens a patient's report against recruiting oncology trials. It asks each trial center's own agent which cohorts are open, then checks the trial's public eligibility criteria against the report inside the browser, so the report stays on the device.

**Research and nurse-navigator pre-screening. Your oncology team confirms eligibility.**

## Requirements

- Node 20 or later
- Git

## Run it locally

```sh
git clone <repository URL> trialmatch
cd trialmatch
npm ci
npm test
npm run build
npm run serve
```

`npm run build` writes the planner and the three test centers to `dist/`. `npm run serve` serves them on the origins in `origins.local.json`. Open http://127.0.0.1:8090 for screening and http://127.0.0.1:8090/results for the benchmark. Stop the server with Ctrl-C.

## Turn any trial into a center

`trial-node` reads one live ClinicalTrials.gov record and writes a center bundle: published records, a site memo, an agent network, a copy of the registry record and the compiled rules.

```sh
node trial-node/cli.mjs NCT06908304 --out ./generated/thio --caller https://trialmatch.markmorgan-dev.workers.dev
```

The output folder must be new or empty. Pass `--force` to write into an existing folder. It overwrites only the files trial-node generates and leaves everything else in place. Pass `--record data/frozen/NCT06908304.json` to build from a saved record instead of the live registry.

## What is simulated

The generated center's slots, stipends and visit dates are simulated placeholders, not availability from an authorized site. All three demo centers (Thoracic Center A, Biomarker Center B and Regional Oncology C) are test publishers operated by the TrialMatch team. They wrap real ClinicalTrials.gov records but are not hospitals and are not affiliated with any sponsor or trial site. Every patient profile and sample report is synthetic.

## License

TrialMatch's own code is under the MIT License. See `LICENSE`.

The vendored nsdeploy runtime in `runtime/`, which the `bridge/` page loads, keeps its Apache License 2.0 (`runtime/LICENSE.txt`). Dependencies such as pdf.js and pdf-lib keep their own licenses. The fonts are under the SIL Open Font License 1.1. See `fonts/NOTICE.txt` and `fonts/OFL.txt`.
