# TrialMatch

TrialMatch compares a pathology or sequencing report with the eligibility criteria for oncology trial cohorts. It shows the report values, the corresponding protocol clauses, and what still needs review.

**For research and nurse-navigator pre-screening. Your oncology team confirms eligibility.**

[Open the demo](https://trialmatch.markmorgan-dev.workers.dev) · [Benchmark](https://trialmatch.markmorgan-dev.workers.dev/results) · [Conformance](https://trialmatch.markmorgan-dev.workers.dev/conformance)

## Screen a report

1. **Start with a report or an example.** The workspace opens empty. Drop or choose a text-based PDF, or choose **Paste report text** and include the full report, including all gene results. A listed gene with no result line can be read as negative. To explore without a report, choose one of the two synthetic cases or the two-column sample PDF.
2. **Confirm the values.** Compare each value with its source. Resolve conflicting readings or leave them unset. The PDF reader checks up to 12 pages and flags any it skipped. For scans, use a text-based export or paste the text.
3. **Read the chart.** The cohort list separates trials to discuss, trials with a documented conflict, and cohorts that are closed or paused at the site. Select a row to compare the report with a protocol clause. Expand the checks for what was evaluated and what still needs review. **Edit values** lets you change a confirmation and update the screening.
4. **Export physician dossier** downloads a PDF with the summary, confirmed values and an appendix of checks. It may contain identifying information, including the original file name for an imported PDF. Review it before sharing. **Replace report** returns to intake. **Back to screening** restores the current chart until another report is screened.

The report, extracted values and screening stay inside a sandboxed browser frame. The page passes public offers, rules and cohort selections into it. The frame sends no messages back. **Privacy** shows the outgoing byte count. Screening uses deterministic rules from `criteria-kit` and needs no model key.

## Check availability

The chart starts with previously published offers. The **Centers** column appears alongside the chart on desktop and below it on a phone. Each center starts collapsed. Expand a row to see its cohorts, dates and request options. Choosing a cohort there also selects it in the private chart. **Add a center** expands a form for another publisher's network URL.

**Check live availability** shows the public request and lets you choose which centers to ask. Each selected center publishes its own agent network and records. TrialMatch runs the agents in the tab and checks their answers against those records. The three included centers simulate availability.

With no key saved, the page checks `/api/public-otari/status`. When funded, TrialMatch pays for model calls through `/api/public-otari` after consent. The shared allowance counts model calls, and one check can use several. If the allowance runs out or the relay is unavailable, the dialog offers **Connect with Otari** or **Use a model key instead**. A saved key uses your own provider.

For a requestable cohort, **Request a slot** checks that the offer is current. Review the trial, center, cohort, visit window and exact fields, then continue to the center's own confirmation window. A test center records a simulated receipt. No hospital is contacted and no clinical visit is booked.

## Ask the planner with your own key

Use **Agent network** for public questions about studies and centers. Keep patient information out of this form. The planner runs in the tab and can read public eligibility text from ClinicalTrials.gov. It shows the center's origin and the proposed request before asking for permission to contact that center.

Paste a model key and the page picks the provider by the key's prefix:

| Key starts with | Provider | Default model |
|---|---|---|
| `otk_` / `otk_v1_eu_` | Otari US / EU | the planner's own (`google/gemini-3.1-flash-lite`) |
| `sk-` | OpenAI | `gpt-5.5` |
| `sk-ant-` | Anthropic | `claude-sonnet-4-6` |
| `sk-or-` | OpenRouter | `google/gemma-4-31b-it:free` |
| `AIza` / `AQ.` | Google Gemini | `models/gemini-3.8-flash` |
| `gsk_` | Groq | `openai/gpt-oss-120b` |
| `hf_` | Hugging Face | `openai/gpt-oss-120b` |

**Custom endpoint** accepts an OpenAI-compatible base URL and a model name. The key is kept in the tab's `sessionStorage` and sent only as a bearer header to that provider's `/chat/completions`. It never goes to TrialMatch's server, and closing the tab forgets it.

The [conformance page](https://trialmatch.markmorgan-dev.workers.dev/conformance) separates recorded checks from live reads of the planner and center origins. It also compares the current planner version with the one used for the receipts.

## Reusable tools

Both tools are MIT and work without the rest of TrialMatch.

### criteria-kit: eligibility rules with three answers

`criteria-kit` (package `@trialmatch/criteria-kit`) compiles a trial's ClinicalTrials.gov eligibility text into typed rules. Each rule links back to its source clause. A profile check returns one of three answers:

- `conflict`: documented criterion conflict, with the clause quoted verbatim
- `unknown`: needs oncologist check (missing data, or a clause the compiler won't guess at)
- `clear`: no conflict in the checks run

```sh
npm install ./trialmatch/criteria-kit
```

```js
import { compileRecord, screen } from "@trialmatch/criteria-kit";

const rules = compileRecord(record); // { nct, eligibility, version_date, conditions } from ClinicalTrials.gov
const run = screen(rules, {
  as_of: "2026-12-02",
  tumor: { site: "lung", histology: "nsclc" },
  therapies: { history_complete: true, items: [{ agent: "osimertinib", class: "EGFR-TKI", systemic: true }] },
  facts: { crcl: { value: "54", unit: "mL/min", method: "cockcroft-gault", weight_basis: "actual", date: "2026-11-24" } },
});

run.verdict;   // "conflict"
run.conflicts; // [{ text: "○ Creatinine clearance (CrCl) ≥ 60 mL/min …", why: "Creatinine clearance 54 mL/min … needs ≥ 60 mL/min …" }, …]
rules.source;  // "https://clinicaltrials.gov/study/NCT06908304"
```

`data/frozen/` has saved records to try it on. Lines the compiler can't check safely come back as `unchecked` with a reason. If one bears on a field in the profile, the answer stays `unknown`.

### trial-node: turn any trial into a center

`trial-node` takes any ClinicalTrials.gov NCT ID and writes a standalone center publisher: an agent manifest, an agent network, offer records under the `trialmatch-offer/v1` contract, a copy of the registry record and the compiled rules. The folder is a ready Cloudflare Worker (`wrangler.jsonc`, `worker.js`, `public/`).

```sh
node trial-node/cli.mjs NCT06908304 --out ./generated/thio --caller https://trialmatch.markmorgan-dev.workers.dev
```

- `--out` must be a new or empty folder. `--force` writes into an existing one, overwriting only the files trial-node generates.
- `--caller` is the planner origin allowed to send slot requests. Leave it out for a read-only center.
- `--record data/frozen/NCT06908304.json` builds from a saved record instead of the live registry. `--today YYYY-MM-DD` pins the dates.

**How a real center joins.** It publishes the same manifest, network and offer records from its own origin. A visitor can add it on the screening page by its agent network URL. For a standing link, the planner lists the center's origin in `allowed_peers` in its agent manifest.

## Run it locally

Requires Node 20 or later and Git.

```sh
git clone https://github.com/markmdev/trialmatch trialmatch
cd trialmatch
npm ci
npm test
npm run build
npm run serve
```

`npm run build` rebuilds four bundles in `dist/` using `origins.local.json`. The planner, intake frame, results and conformance pages are in `dist/trialmatch/`. The test centers are in `dist/thoracic/`, `dist/biomarker/` and `dist/regional/`. Run the build again after changing source files.

`npm run serve` serves those bundles on separate loopback ports. Open [screening](http://127.0.0.1:8090), [results](http://127.0.0.1:8090/results) or [conformance](http://127.0.0.1:8090/conformance). The local server has no funded relay, so a live check offers the own-key options. Stop the servers with Ctrl-C.

For the Chromium suite, install Playwright and its Chromium binary, then run `npm run test:browser`. If Playwright lives outside the project, set `PLAYWRIGHT_MODULE` to its `index.mjs`. The tests build fresh bundles on temporary loopback ports, use generated reports and stand-in model responses, and exercise consent, center failures, privacy, PDF downloads and keyboard navigation at desktop and phone sizes.

## Benchmark

A blind, pre-registered comparison on 50 recruiting oncology trials and 150 synthetic trial–profile pairs: a raw language model against the TrialMatch rule compiler, scored against an answer key from two independent reviewers.

| | Rule compiler | Raw model |
|---|---|---|
| Conflict calls the key agrees with | 33/33 | 82/94 |
| False clears | 0/98 | 7/98 |
| Conflicts found | 33/98 (33.7%) | 82/98 (83.7%) |
| Sent to oncologist review | 117/150 (78%) | 23/150 (15.3%) |

The rule compiler is precise but cautious: it found about a third of the conflicts, made no clear calls, and sent most pairs to an oncologist. The profiles are synthetic and the reviewers are not clinicians. This measures rule matching, not clinical eligibility. `/results` recomputes the rule-compiler side in the browser, and `npm test` checks the same figures.

## What is simulated

Center slots, stipends and visit dates are simulated placeholders, not availability from an authorized site. That includes centers generated by `trial-node`. The TrialMatch team operates all three test centers (Thoracic Center A, Biomarker Center B and Regional Oncology C). They wrap real ClinicalTrials.gov records but are not hospitals and are not affiliated with any sponsor or trial site. The bundled example profiles and sample reports are synthetic.

## License

TrialMatch's own code, including `criteria-kit` and `trial-node`, is under the MIT License. See `LICENSE` and `criteria-kit/LICENSE`.

The vendored nsdeploy runtime in `runtime/`, which the `bridge/` page loads, keeps its Apache License 2.0 (`runtime/LICENSE.txt`). Dependencies such as pdf.js and pdf-lib keep their own licenses. The fonts are under the SIL Open Font License 1.1. See `fonts/NOTICE.txt` and `fonts/OFL.txt`.
