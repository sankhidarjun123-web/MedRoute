# MedRoute AI: build plan

Draft 1, 15 November 2026. Status: awaiting approval. Nothing is built yet.

This plan replaces the proposal PDF wherever the two differ. Section 2 lists every difference and the reason for it.

## 1. What we are building

MedRoute AI recommends which hospital an ambulance should go to. For each emergency it estimates how urgent the patient is, works out which hospitals can treat them, and picks the one where the patient is expected to start receiving the right care soonest, counting both the drive and the wait on arrival. It shows its reasons, and it changes the recommendation if traffic or hospital capacity changes on the way.

It is a decision-support prototype for a college project and a research paper. It is not a clinical tool: the crew makes the decision, no real patient is ever involved, and the system gives an "acuity estimate", never a diagnosis.

There are three deliverables:

1. **A live demo.** A dashboard where you create an emergency, see the recommendation and route, then trigger a traffic jam or hospital overload and watch it reroute.
2. **Trained models with honest numbers.** Each model is measured against a simple non-ML baseline.
3. **An experiment harness.** One command replays thousands of simulated emergencies under different selection policies and writes the paper's results table.

## 2. Changes from the proposal

| # | The proposal said | This plan does | Why |
|---|---|---|---|
| 1 | Static synthetic datasets | One simulated city ("the world") with hospitals, patients, traffic and ambulances | One component does three jobs: it produces training data, it is the live world behind the demo, and it runs the paper's experiments. It also lets a decision feed back: sending a patient to a hospital raises that hospital's load. |
| 2 | Severity model trained on synthetic patients | Severity model trained on real public triage data (560,486 emergency visits with nurse-assigned urgency levels) | With synthetic patients we would write the labels ourselves and the model would only learn our own rule back. Real data makes the accuracy figure mean something. |
| 3 | Resource matching, technique unspecified | A fixed, readable rule table | "Stroke needs a CT scanner" is a rule, not a prediction. A table can be checked, sourced and explained. |
| 4 | Suitability = Care Fit + Resource Availability + Predicted Capacity + ETA Factor + Operational Load Factor | One score in minutes: expected time until the right care begins | The five factors have no common unit, so their weights are arbitrary. Minutes can be added, compared and explained: "6 minutes further, about 25 minutes less waiting". |
| 5 | A separate ML model for ETA | ETA from the fastest path on a road graph with traffic-adjusted speeds | We simulate the traffic ourselves, so an ML model would only re-learn our own numbers. Kept as a stretch item. |
| 6 | Google OR-Tools for optimization | Not in the core | Choosing for one ambulance is filter, score, sort. OR-Tools becomes useful only when assigning several ambulances at once, which is a stretch item. |
| 7 | Leaflet or Mapbox | Leaflet with OpenStreetMap tiles | No account, token or billing. |
| 8 | PostgreSQL | SQLite by default, PostgreSQL by changing one setting | Neither PostgreSQL nor Docker is installed on this machine, and the data that needs a database is small. The code uses SQLAlchemy, so both work. |
| 9 | Gemini writes the explanation | Our code computes the reasons; Gemini only rewords them | The reasons must be true. Every number in Gemini's sentence is checked against ours, and our own text is shown if the check fails or the API is slow. |
| 10 | Reroute when conditions change | Reroute only when the gain is worth it | Without a threshold the recommendation flips between two near-equal hospitals. |
| 11 | The system sees current hospital status | Hospital status arrives late, by a configurable delay | Real status feeds are minutes old. Perfect live data would make the results unrealistically good, and stale data is exactly where forecasting earns its place. |
| 12 | Demo first | Experiment harness built before any screen exists | The paper's results table depends only on the simulator and the decision logic, so it can exist early and be re-run as the system improves. |
| 13 | Three user types, AI assistant as a main feature | Two screens, no login; the assistant comes last | The assistant is the least essential part and the first thing to cut if time runs short. |
| 14 | Hospital names not discussed | Real hospital locations from OpenStreetMap, invented names and invented capacities | The demo must never appear to state facts about a real hospital's beds. |

Kept as proposed: React and Tailwind, FastAPI, XGBoost, feature-contribution explanations (SHAP), Gemini, the map, the hospital capacity dashboard, the reroute demo and the "not a clinical tool" boundary.

## 3. Open decisions

These are assumed until you say otherwise.

| Decision | Assumed for now |
|---|---|
| Deadline | Unknown. Phases are ordered so that stopping after phase 6 or any later phase still leaves a complete demo. |
| Team | One person working with an AI assistant. Tasks that can run in parallel are marked. |
| City for the map | Not chosen. A synthetic grid city is used until then, so this blocks nothing. Switching to a real city is one setting. |
| Database | SQLite, unless your college expects PostgreSQL specifically. |
| Paper | Built around "nearest hospital vs multi-criteria selection", with forecasting accuracy as a supporting section. Format still to come from you. |

## 4. How it works

### 4.1 The simulated world

The world advances one simulated minute at a time. Every random choice comes from a seeded generator, so the same seed always replays the same day.

| Part | What it models |
|---|---|
| Hospitals | 8 to 15 hospitals. Each has treatment bays, a waiting queue, ICU beds, a list of capabilities, and its own stream of walk-in patients that varies by hour and weekday. |
| Emergencies | Ambulance calls appear across the map at a rate that varies by time of day, each with a category and an urgency level. |
| Traffic | Road speed = normal speed x a factor for road type and hour x a factor for any active incident. |
| Ambulances | Each ambulance moves along its route minute by minute. |
| Information delay | The decision logic sees each hospital's status as it was some minutes ago. The delay is a setting. |

Every parameter lives in one config file with a note on where the value came from.

### 4.2 Patient assessment

The crew enters age, vital signs (heart rate, breathing rate, blood pressure, oxygen saturation, temperature, level of consciousness) and picks an emergency category from a list.

The system returns an **acuity level** from 1 (most urgent) to 5 (least urgent). This is the scale triage nurses use in the training data (the Emergency Severity Index).

Two implementations sit behind one interface:

- **Rule-based:** the NEWS2 early-warning score plus red-flag rules, mapped to levels 1 to 5. Built first; it is the baseline and the fallback.
- **ML:** an XGBoost classifier trained on the real triage data, using only what a crew would know in the ambulance.

The category is chosen by the crew, not predicted.

### 4.3 What the patient needs

A rule table maps category and acuity to capabilities. Required capabilities are hard limits; preferred ones only affect the score. Illustrative rows (each will carry a source before the paper):

| Category | Required | Preferred |
|---|---|---|
| Suspected heart attack | Cath lab, cardiologist on call | Cardiac ICU |
| Stroke | CT scanner, stroke treatment | Neurosurgery |
| Major trauma | Trauma surgeon, operating theatre, blood bank | Neurosurgery, ICU |
| Breathing failure | ICU bed with ventilator | Lung specialist |
| Obstetric | Obstetrician, labour ward | Newborn ICU |
| Child | Paediatric emergency care | Paediatric ICU |
| Burn | Burn unit | |
| General | Emergency department | |

### 4.4 Filter

Hospitals missing any required capability are removed. If none remain, the system says so and falls back to the nearest emergency department, flagged clearly.

### 4.5 Load forecast

For each remaining hospital the system forecasts emergency-department occupancy and free ICU beds at the moment the ambulance would arrive.

Three implementations sit behind one interface:

- **Persistence:** load stays as last reported.
- **Seasonal:** load matches the same time last week.
- **ML:** an XGBoost model using recent load, its trend, hour, weekday, how old the last status report is, and how many ambulances are already heading there.

That last input is something no navigation app has: the system knows where it has already sent patients.

### 4.6 Travel time

The road graph is built once from OpenStreetMap, clipped to a district of roughly 5,000 to 20,000 junctions, and stored as a file. At runtime the fastest path uses traffic-adjusted travel times. Shortest paths from every hospital are cached and refreshed when traffic changes.

### 4.7 The score

```
time_to_care(h) = travel(h) + wait(h) + diversion_risk(h) + preference_penalty(h)
```

| Term | Meaning |
|---|---|
| travel | Minutes by the fastest route in current traffic. |
| wait | Expected minutes from arrival to treatment at the forecast load. Acuity 1 and 2 patients skip the queue, so this is near zero for them. For acuity 3 to 5 it grows with occupancy. |
| diversion_risk | Probability the needed bed is taken on arrival, times the minutes to the next capable hospital. This is what matters most for the sickest patients. |
| preference_penalty | A fixed number of minutes for each missing preferred capability. A named setting, varied in the experiments. |

The hospital with the lowest total wins.

Using the proposal's own example with illustrative numbers: Hospital A is a 6-minute drive but has no ICU bed, so for a patient who needs one it is filtered out. For a moderate patient, A scores 6 + 70 minutes of waiting = 76, and B scores 10 + 20 = 30. B wins both times, and the reason is visible.

### 4.8 Explanation

Our code compares the chosen hospital with the nearest one and with the runner-up, term by term, and writes plain reasons: "Nearest hospital excluded: no cath lab", "6 minutes further than Hospital C, about 25 minutes less waiting". Gemini may reword these into one sentence. The hospital name and every number must survive unchanged, otherwise our text is shown.

Separately, SHAP shows the main inputs behind each model prediction (for example why occupancy is forecast to rise).

### 4.9 Rerouting

The recommendation is recalculated when a hospital's status changes, when a traffic incident appears, and at a regular interval.

The destination changes only if:

- the current hospital can no longer treat the patient, or
- another hospital is better by more than the larger of 3 minutes or 15% of the remaining drive.

In the final few minutes before arrival it changes only for the first reason. The crew sees the reason and can accept or override; overrides are logged.

### 4.10 Assistant

A chat panel backed by Gemini function calling. It can only read: hospital status, the candidate list, the reasons for a recommendation, a comparison of two hospitals. It never chooses a hospital.

## 5. Architecture

```
 React dashboard --- REST ---> FastAPI ---> decision core ---> severity model
        ^                         |               |----------> requirements table
        +--------- live stream ---+               |----------> load forecaster
                                  |               |----------> road graph (travel time)
                                  v               +----------> explainer ---> Gemini (reword only)
                           simulated world
                    (hospitals, traffic, ambulances)
                                  ^
                                  |
                    experiment runner (no screen, no Gemini)
```

### Stack

| Layer | Choice |
|---|---|
| Frontend | React, Vite, TypeScript, Tailwind, react-leaflet, Recharts, TanStack Query |
| Frontend types | Generated from the backend's OpenAPI schema, so a mismatch fails the build |
| Backend | Python 3.12, FastAPI, Pydantic, SQLAlchemy |
| Live updates | Server-Sent Events for the stream; plain REST for commands |
| Storage | SQLite for cases and the decision log. Hospital profiles, the rule table and scenarios are versioned files. Experiment output is CSV. |
| ML | pandas, NumPy, scikit-learn, XGBoost, SHAP |
| Routing | OSMnx to build the road graph once; NetworkX at runtime |
| LLM | `google-genai` SDK. The model name is a setting because Google renames models often. |
| Tests | pytest, Vitest, one Playwright flow |
| CI | GitHub Actions |
| Hosting | Vercel for the frontend, Render free tier for the backend. The demo runs from the laptop first; hosting is a bonus. |

### Repository layout

```
backend/
  app/
    api/         routes: cases, hospitals, simulation, stream, assistant
    core/        settings, errors, logging
    domain/      triage, requirements, filter, scoring, rerouting (pure logic)
    ml/          feature building, model loading, forecasters
    routing/     road graph, traffic model, shortest paths
    sim/         the world: hospitals, arrivals, traffic, ambulances, scenarios
    llm/         Gemini client, explanation rewording, assistant tools
    db/          tables and data access
  training/      data preparation and model training scripts
  experiments/   policy comparison runner, metrics, table export
  tests/
frontend/
  src/features/  emergency, map, hospitals, recommendation, simulation, assistant
config/          hospital profiles, rule table, world parameters, scenarios
data/            downloaded and generated data (not committed)
docs/
```

### Conventions

- Tests are written before the code. Coverage gate at 80%.
- Data objects are immutable; functions return new values.
- Every API response uses one envelope: success flag, data, error, metadata.
- Vital signs and all other inputs are range-checked at the API boundary.
- The Gemini key lives only in the backend's environment file.

## 6. Data

| Data | Source | Used for |
|---|---|---|
| Triage records | NHAMCS emergency-department public-use files, US CDC / NCHS, 2018 to 2022: 40,686 usable visits with the nurse's triage level and vital signs. Public domain, no sign-up. | Training and testing the severity model |
| Road network and hospital locations | OpenStreetMap | Road graph and map |
| Hospital capacity, patient flow, traffic | Simulated | Everything else |

Notes:

- As built: the plan first named the Yale emergency-visit dataset, which has no stated licence. The public-domain NHAMCS survey was used instead. The raw files stay out of the repository; `python -m training.severity.download` fetches them.
- The Korean KTAS set and the Hong Kong waiting-time feed were considered and not used. The forecaster is trained and tested on simulated history only, and the paper must say so.
- Triage data is recorded at the hospital door, not in the ambulance. We train on what a crew would also know and state this limit in the paper.
- No public hourly occupancy or ICU data per hospital was found anywhere. That part stays simulated.

## 7. Experiments for the paper

### Policies compared

| Policy | Chooses |
|---|---|
| Nearest | The closest hospital |
| Nearest capable | The closest hospital that has every required capability |
| MedRoute, last-known load | Lowest time to care, using the last reported status |
| MedRoute, forecast load | Lowest time to care, using the forecast (seasonal, then XGBoost) |
| Oracle | Lowest time to care, knowing the true future load. An upper bound no real system can reach. |

### Method

- Three scenarios: normal day, surge, one hospital out of action.
- Every policy sees the identical stream of emergencies.
- At least 30 seeds per scenario; results reported as mean with a 95% confidence interval.
- Gemini takes no part in any experiment.

### Measures

- Time to the right care: mean and 95th percentile.
- Share of heart-attack, stroke and trauma patients reaching a capable hospital within a target time.
- Share delivered to a hospital missing a required capability.
- Share arriving at an overloaded emergency department.
- How evenly load is spread across hospitals.
- Minutes each ambulance is tied up per case. Going further costs the next patient, so this has to be reported.
- Reroutes per case.

### Sweeps

- Information delay: 0, 5, 15, 30 minutes.
- Preference penalty.
- Reroute threshold, including off, to show the flip-flopping it prevents.
- Demand level.

### Positioning

A 2024 paper (Xu et al., BMC Health Services Research) already combines forecast bed availability with routing to recommend a hospital, tested in simulation. Ours cannot claim that idea as new. Angles that are still open:

- How much stale hospital information costs, and how much of the gap to the oracle forecasting wins back.
- An urgency-aware score in minutes rather than abstract weights.
- A switching threshold for mid-journey rerouting.
- An open, reproducible simulator.

The limitation to state plainly: the world is simulated, so the results show how the policies compare under our assumptions, not what would happen in a real city.

## 8. Phases

Sizes are relative (S, M, L). They will be mapped to dates once the deadline is known.

### Phase 0: setup (S)

| Task | Done when |
|---|---|
| Create `backend/` and `frontend/` skeletons | One placeholder test passes on each side |
| Settings loaded from an environment file | A missing setting gives a clear error at start-up |
| Git repository, then CI | A push runs both test suites |
| Coverage gate | The run fails below 80% |

### Phase 1: the world (L)

| Task | Done when |
|---|---|
| Grid city road graph | A shortest-path test passes on it |
| Real-city road graph builder | The graph file loads in under 2 seconds |
| Hospital profiles with a schema | 8 to 15 hospitals load and validate |
| Traffic model | Speed factors are pure functions with tests |
| Emergency generator | The same seed gives the same stream |
| Hospital queues and beds, minute by minute | A 7-day run with no screen prints a load series, and two runs with one seed match exactly |
| Load-history export | It writes a CSV ready for model training |

Hospital profiles, the traffic model and the emergency generator can be built in parallel.

### Phase 2: decision core on rules (M)

Depends on phase 1.

| Task | Done when |
|---|---|
| Rule-based acuity | Tests cover every level boundary |
| Requirements table and matcher | One test per category |
| Filter | Hospitals missing a required capability are excluded; the empty case is tested |
| Travel-time cache | It matches a direct shortest-path calculation |
| Score with a term-by-term breakdown | A hand-worked example matches |
| Nearest, nearest-capable and MedRoute policies | Each has a test, and the proposal's A-versus-B example picks B |

### Phase 3: experiments, first version (M)

Depends on phase 2. **This produces the first results table.**

| Task | Done when |
|---|---|
| Runner: policy x scenario x seed | 30 seeds finish in under 10 minutes |
| Persistence and seasonal forecasters | MedRoute runs on forecast load with no ML |
| Oracle policy | It beats or ties every other policy |
| Measures | Tests use small cases with known answers |
| Table export | One command writes the table with confidence intervals |

### Phase 4: models (M to L)

Depends on phase 1 for data. Independent of phases 5 and 6, so it can run alongside them.

| Task | Done when |
|---|---|
| Prepare the triage data | A cleaned file holds only ambulance-knowable columns |
| Severity classifier | Accuracy against the rule-based baseline is reported on held-out data, with under-triage (calling a patient less urgent than they are) reported separately |
| Load forecaster | Error per horizon is reported against persistence and seasonal on held-out weeks. A result where ML does not win is recorded as it is. |
| Plug both in behind their interfaces | The rule-based version takes over if a model fails to load |
| SHAP factors | The top three inputs appear with each prediction |
| Re-run phase 3 with the ML forecaster | The table gains a row |

### Phase 5: API and dispatch screen (M to L)

Depends on phase 2.

| Task | Done when |
|---|---|
| Endpoints for cases, hospitals and recommendations | Out-of-range vitals are rejected with a clear message |
| Generated frontend types | The frontend build fails on a schema mismatch |
| Emergency form | Its tests pass |
| Map with hospitals and route | The recommended route draws on the map |
| Ranked hospital list with reasons | The breakdown in minutes is visible for each candidate |

The form and map can be built against mock data while the endpoints are written.

### Phase 6: live world and rerouting (L)

Depends on phase 5. **This completes the demo.**

| Task | Done when |
|---|---|
| Simulation clock | Pause, play and speed are tested |
| Live stream | The screen updates every tick |
| Incidents: traffic jam, overload, outage | Road speeds or hospital load change as triggered |
| Rerouting rule | Tests cover switch, no switch, and close to arrival |
| Control screen | Capacity dashboard and incident buttons work |
| Scripted, seeded demo scenario | It plays out identically every time |
| End-to-end test | Create, recommend, overload, reroute passes automatically |

**Minimum line: phases 0 to 6.** If time is short, phase 4 shrinks to the load forecaster alone.

### Phase 7: Gemini (S to M)

Depends on phase 5.

| Task | Done when |
|---|---|
| Rewording with number check, timeout and fallback | Tests pass against a fake Gemini client |
| Assistant with read-only tools | It answers three scripted questions correctly |

### Phase 8: full experiments (M)

Depends on phases 3 and 4.

| Task | Done when |
|---|---|
| Sweeps and the threshold-off comparison | Figures are generated by one command |
| Forecaster tested on Hong Kong data | Error against both baselines is reported |
| Severity model tested on the Korean data | The result is reported |
| Freeze results | A git tag matches the table in the paper |

### Phase 9: hosting and polish (S to M)

| Task | Done when |
|---|---|
| Host frontend and backend | A public link works |
| Disclaimers on screen | Visible on both screens |
| Demo script | Rehearsed, with a laptop-only fallback |

### If time runs short, cut in this order

1. The chat assistant.
2. The ML severity model (keep the rule-based one).
3. SHAP.
4. Hosting (demo from the laptop).
5. Charts on the control screen.

Never cut: seeded runs, the switching threshold, the experiment harness.

### Stretch

- A fleet of ambulances, so a long trip delays the next call, with OR-Tools assigning several ambulances at once.
- A learned correction to travel time.
- A form for hospitals to update their own capacity.

## 9. Risks

| Risk | Response |
|---|---|
| "You built the world so your method wins." | Parameters with stated sources, sweeps over the ones that matter, the oracle and nearest-capable baselines, and an explicit limitations section. |
| The ML forecaster does not beat the simple baselines. | Report it. Over a 10 to 20 minute drive load changes little, so this is a real possibility and a legitimate finding. Delayed status reports are where forecasting should help most. |
| The method looks better than it is because long trips are free. | Report ambulance minutes per case; add the fleet model if time allows. |
| The Render free tier has 512 MB of memory and sleeps after 15 idle minutes. | Ship a pre-built road graph, keep OSMnx out of the running server, and demo from the laptop first. |
| Gemini is slow, rate-limited or changes a number. | Our own text is always available; numbers are checked; replies are cached. |
| The live demo misbehaves. | A scripted, seeded scenario and an automated end-to-end test. |
| Scope grows. | Hold the minimum line; freeze the results table before polishing. |
| The work is read as a clinical claim. | "Acuity estimate", never diagnosis; all capacity data labelled simulated; invented hospital names. |

## 10. Sources

Found on 15 November 2026. Each will be opened and read before it is cited or relied on.

Data:

- Yale triage data: https://github.com/yaleemmlc/admissionprediction and https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0201016
- Korean KTAS data: https://www.kaggle.com/datasets/ilkeryildiz/emergency-service-triage-application
- Hong Kong waiting times: https://data.gov.hk/en-data/dataset/hospital-hadata-ae-waiting-time
- US emergency-visit survey (NHAMCS), a possible third triage source: https://www.cdc.gov/nchs/nhamcs/documentation/index.html

Related work:

- Xu et al. 2024, dispatch recommendation from forecast bed availability: https://doi.org/10.1186/s12913-024-12006-8
- Li et al. 2021, ambulance destinations under offload delay: https://ideas.repec.org/a/eee/jomega/v101y2021ics0305048319308229.html
- Lelo de Larrea et al. 2021, hospital load balancing in New York: https://researchconnect.stonybrook.edu/en/publications/simulating-new-york-city-hospital-load-balancing-during-covid-19/
- Tuominen et al. 2024, forecasting emergency-department occupancy: https://econpapers.repec.org/RePEc:eee:intfor:v:40:y:2024:i:4:p:1410-1420
- Vural et al. 2025, predicting overcrowding: https://arxiv.org/abs/2504.18578

Design references for the simulator (not reused as code):

- https://github.com/uoa-ems-research/JEMSS.jl
- https://github.com/nhsengland/AmbModelOpen

Services:

- Gemini SDK: https://aistudio.google.com/docs/libraries.md.txt
- Render free tier: https://render.com/docs/free
- OSMnx: https://pypi.org/project/osmnx/
