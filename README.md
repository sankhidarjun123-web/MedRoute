# MedRoute AI

**The nearest hospital is not always the right one.** It may have no free ICU bed, no
specialist, or a two-hour queue. MedRoute AI tells an ambulance crew which hospital will
get this patient to the right care soonest, explains why, and changes its mind when a
road jams or a hospital fills up while the ambulance is on its way.

![Dispatch: an ambulance sent past the nearest hospital, with the reasons](docs/screenshots/03-recommendation.png)

In the simulation study, patients reached the right care in **11.5 minutes on average,
against 31.3 minutes** when every ambulance simply drove to the nearest hospital.

This is a college prototype running on simulated data. It is not a medical device.

## Start it

**On Windows, double-click `Start MedRoute.bat`.** It opens in your browser by itself.

Keep the black window open while you use the app. Close it to stop.

The backend requires a PostgreSQL database. For a new Neon database, run
`sql/001_schema.sql`, `sql/002_seed_current_data.sql`, then
`sql/003_hospital_enrollment_and_staff.sql`, then
`sql/004_ambulance_fleet.sql`, then
`sql/005_ambulance_account_profiles.sql`, then
`sql/006_ambulance_glucose_equipment.sql`. If upgrading the existing schema, run the
unapplied migrations in order; do not rerun the seed file.
Set the Neon connection string as `DATABASE_URL`
in the project-root `.env` file before starting the app. Hospital records and new user
accounts are stored in PostgreSQL; passwords are saved as hashes.

MedRoute now opens behind a sign-in screen with separate patient, hospital, doctor,
ambulance and dispatcher workspaces. Patients can create a case and follow its dispatch;
hospital staff can update their own hospital's acceptance, service availability, and ICU beds in service;
ambulance accounts can maintain their own availability and crew notes. Patient accounts
can register directly. Hospital and doctor accounts use their hospital's unique
database enrollment code (select it from `hospitals` to distribute it to authorized staff).
Migration `003` ends by listing each hospital's enrollment code.
Ambulance crew register with a fleet registration number, which can be claimed by one account.
Dispatcher enrollment still uses `MEDROUTE_DISPATCHER_INVITE_CODE` in the root `.env` file.
Hospital and doctor accounts also need their hospital ID. Each account can access only
its permitted dashboard actions and case records.

For each patient call, MedRoute first matches an available ambulance using its base,
response time, equipment, crew roles and the patient's urgency and measurements. The map
shows that ambulance travelling to the patient; at pickup, the hospital recommender runs
and sends the selected hospital the patient's record and the responding ambulance details.

On any other system, or from a terminal:

```bash
node scripts/start.mjs
```

The first run sets everything up (a few minutes, once). After that it starts in about
ten seconds. You need [Python 3.11+](https://www.python.org/downloads/),
[Node.js 20+](https://nodejs.org) and [pnpm](https://pnpm.io/installation) installed.

With internet, the map is a detailed street map (OpenStreetMap). If map tiles are
unavailable, it switches to road data stored in this project. The backend still needs
network access to connect to PostgreSQL.

## Show it in three minutes

1. Open the app. The welcome screen states the idea in one sentence. Press
   **Watch the one-minute demo**.
2. A 58-year-old man with a suspected heart attack appears on **Dispatch**. Point at
   the right-hand panel: the blue card names the hospital, and under it two lanes race:
   this patient, and the same patient under the rule "drive to the nearest hospital".
   It says **about 34 minutes sooner**, because the nearest hospital has no cardiac
   cath lab. On the map, the dashed line is the road not taken.
3. Open the **Hospitals** tab in that panel: every hospital, best first, each with its
   minutes to the right care split into drive, wait and transfer risk.
4. Open **Hospital desk** in the side menu. The hospital already knows who is coming and
   what they need. Press **We are ready**.
5. Go back to **Dispatch** and wait a few seconds. The demo blocks the road ahead, then
   the destination's cath lab goes out of action. The card flips to a new hospital and
   an orange note says why. Nobody pressed anything.
6. Open **Results**: 63% less time to the right care across 1,500 simulated runs, with
   the limits of that claim written underneath.

Then let the teacher try: pick **Stroke**, press **Random spot**, press
**Send ambulance**. On **Hospital desk**, press **Cannot take this patient**, or switch
a service to "Out of action", and watch the ambulance go somewhere else.

## What is on each screen

The same emergency is shown from three sides, as three people would see it.

| Screen | Who it is for | What it does |
|---|---|---|
| **Dispatch** | The control room | Send an ambulance, see where it should go and why, compare every hospital, and change the world under it. |
| **Ambulance** | The crew | Where to go, the route, the message sent ahead to the hospital, each step of the trip, and the controls to overrule the system. |
| **Hospital desk** | One hospital | Who is on the way and what they need. Confirm the team is ready, turn a patient away, or report a service out of action. |
| **All hospitals** | Anyone | Every hospital's load, queue, ICU beds and 30-minute forecast. Cause a rush, fill an ICU or close one. |
| **Results** | The examiner | The evidence: six ways of choosing a hospital compared over the same simulated emergencies. |
| **History** | An auditor | Every decision the system made and every time the crew overruled it, kept across restarts. |

Along the top: pause and speed for the simulated clock, **search** (Ctrl+K jumps to any
screen, hospital or ambulance), the **bell** (everything that just happened), **Ask**
(questions about the current decision) and the guided demo. The side menu also has a
dark theme, the explanation again, and **Start over**.

![The hospital desk: who is on the way, and what the hospital can report](docs/screenshots/05-hospital-desk.png)

## How it decides

For each hospital it estimates one number, in minutes: how long until the right care
begins.

```
time to care = drive + expected wait on arrival + risk of needing a transfer
```

1. **Read the patient.** Vital signs go through a trained model (XGBoost, on about
   40,000 real US emergency visits) with medical safety rules on top. Out comes an
   urgency level from 1 to 5.
2. **Work out what the hospital must have.** A heart attack needs a cath lab. A stroke
   needs a stroke unit. Hospitals without it are ruled out, with the reason shown.
3. **Score the rest.** The drive uses current traffic. The wait uses a forecast of how
   full the emergency department will be when the ambulance arrives, not how full it is
   now. The transfer risk covers things the patient may turn out to need, such as an ICU
   bed.
4. **Pick the lowest total and explain it** in plain sentences built from the numbers.
5. **Keep watching.** Every simulated minute it scores again. It reroutes only when the
   gain is worth the disruption (at least 3 minutes and 15% of the time left), and
   always if the destination stops accepting ambulances.

[docs/EXPLAINED.md](docs/EXPLAINED.md) goes through all of it in plain language, with a
worked example and answers to the questions a viva is likely to ask.

## Results

1,500 simulated runs: 30 random seeds for each policy in each scenario, every policy
facing exactly the same emergencies. Mean ± 95% confidence interval.

| Normal days | Time to the right care | Critical patients in care within 30 min | Needed a transfer |
|---|---|---|---|
| Nearest hospital | 31.3 ± 1.6 min | 40.5% | 21.5% |
| Nearest hospital that can treat the patient | 26.2 ± 1.6 min | 89.7% | 5.9% |
| **MedRoute, with the trained forecast** | **11.5 ± 0.3 min** | **97.0%** | **1.9%** |
| Oracle that knows the future (cannot exist) | 9.0 ± 0.2 min | 99.4% | 0.1% |

The gap holds in a mass-casualty incident (13.5 against 47.1 minutes) and with the
largest hospital closed (12.2 against 35.5). The full tables, the sensitivity tests and
the model scores are in [backend/results/experiments.md](backend/results/experiments.md)
and on the Results screen.

### What this does not show

- The city is simulated. Hospital capacities, patient flows and traffic are plausible
  assumptions, not measurements. Hospital names and capacities are invented on purpose.
- Time to care is not the same as outcome. Nothing here measures whether patients did
  better.
- The urgency model agrees with the triage nurse on about 55% of visits. That is better
  than the rule-based score (about 30%) but only a little better than always answering
  "level 3". It is useful as one input with safety rules on top, not as a triage tool.
- A longer drive keeps an ambulance away from its next call. That cost is reported but
  its knock-on effect is not simulated.

## Project layout

```
Start MedRoute.bat     double-click to run
scripts/               start, set-up and development scripts
backend/               Python: the decision logic, the simulator, the models, the API
  app/domain/          triage, requirements, scoring, rerouting, explanations
  app/routing/         road graph, traffic, travel times
  app/sim/             the simulated hospitals and city
  app/ml/              the urgency model and the load forecaster
  app/live/            the running world behind the dashboard
  app/api/             the web API
  experiments/         the simulation study
  training/            scripts that train the two models
  tests/               470 tests, 98% coverage
frontend/              TypeScript and React: the dashboard
  src/features/        one folder per part of the screen
  e2e/                 browser tests of the real app
config/                the city's hospitals, the rule table and every tunable number
data/city/             the road network
docs/                  the plan, the explainer and screenshots
```

## For developers

```bash
node scripts/setup.mjs      # one-time set-up
node scripts/dev.mjs        # backend + dashboard with live reload, on http://localhost:5173

pnpm test                   # backend and dashboard unit tests
pnpm test:e2e               # browser tests against the real app
```

Regenerating what the app ships with (run from `backend/`, with `.venv` active):

```bash
python -m experiments.run              # the simulation study (about 15 minutes)
python -m training.forecast.train      # the load forecaster
python -m training.severity.download   # the public triage records (US CDC, NHAMCS)
python -m training.severity.train      # the urgency model
python -m tools.build_city --name "New Delhi" --lat 28.6139 --lon 77.2090 --radius 6000
```

`node frontend/tools/screenshots.mjs` retakes the screenshots in `docs/screenshots`.

### Optional: reworded explanations with Gemini

Copy `.env.example` to `.env` and add a `GEMINI_API_KEY`. The explanations are then
reworded by Gemini and the **Ask** panel answers free-form questions. Every reworded
sentence is checked against the real numbers and thrown away if it changes one. Without
a key the app uses its own built-in explanations, which is how it has been tested; the
Gemini path has not been run against the live service.

## Data and credits

- Road network and hospital locations: © OpenStreetMap contributors, under the
  [Open Database License](https://www.openstreetmap.org/copyright).
- Triage records for the urgency model: the National Hospital Ambulatory Medical Care
  Survey, emergency department public-use files 2018 to 2022, US CDC / NCHS.
- Early-warning score: NEWS2, Royal College of Physicians, 2017.
- Everything else, including every hospital name, capacity and patient, is simulated.
