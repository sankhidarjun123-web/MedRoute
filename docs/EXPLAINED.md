# MedRoute AI, explained

This is the whole project in plain language. Read it once before you present, and you
will be able to answer almost anything you are asked.

## The problem in one minute

When an ambulance picks up a patient, the usual rule is: drive to the nearest hospital.

That rule fails more often than people expect. The nearest hospital may not have the
equipment this patient needs. Its emergency department may be full, so the patient waits
in a corridor. Its ICU may have no free bed, so the patient is stabilised and then moved
to a second hospital, which costs half an hour or more at the worst possible time.

The crew cannot see any of that from the road. MedRoute AI can, and it answers one
question: **which hospital gets this patient to the right care soonest?**

"The right care" is the important phrase. Reaching a building quickly is not the goal.
Starting the correct treatment quickly is.

## What the system does, step by step

### 1. It reads the patient

The crew enters the type of emergency and the vital signs: heart rate, breathing rate,
blood pressure, oxygen level, temperature, how alert the patient is.

From these it estimates **urgency on a scale of 1 to 5**, where 1 is "immediate" and 5
is "non-urgent". Two things work together:

- **A trained model** (XGBoost) that learned from about 40,000 real emergency visits in
  a public US government survey, where a triage nurse had given each patient a level.
- **Safety rules** on top. These use NEWS2, the early-warning score used in UK
  hospitals, plus red flags such as very low oxygen. If a rule says "this is an
  emergency", the patient is treated as one, whatever the model said.

Why both? A model can be wrong in ways nobody predicted. The rules are a floor it cannot
go below.

### 2. It works out what the hospital must have

A table in `config/requirements.yaml` says what each kind of emergency needs:

- Heart attack: a cardiac cath lab. Without one, the hospital cannot treat it.
- Stroke: a stroke unit.
- Serious injury: a trauma surgery team.
- And for the sickest patients, a chance of needing an ICU bed.

Things the patient **must have** rule a hospital out completely. Things the patient
**may need** become a risk, counted in step 3.

### 3. It scores every remaining hospital, in minutes

```
time to care = drive + expected wait on arrival + risk of needing a transfer
```

- **Drive.** The fastest route through the road network with current traffic.
- **Expected wait.** How long before a treatment bay is free. This depends on how full
  the emergency department will be *when the ambulance arrives*, not now. A second
  trained model forecasts that. Sicker patients are seen first, so they wait less.
- **Transfer risk.** If the patient has a 1 in 7 chance of needing an ICU bed, and there
  is a 20% chance none is free on arrival, the cost is that chance multiplied by the
  time a transfer would take.

All three are in minutes, so they can simply be added. **The lowest total wins.**

### 4. It explains itself

Every recommendation comes with reasons in plain sentences: what the patient needed,
why the nearest hospital was passed over, how long the wait is expected to be, and what
the next best choice was. These sentences are built directly from the numbers, so they
cannot say anything the numbers do not.

### 5. It keeps watching, and reroutes when it should

Every simulated minute the system scores all the hospitals again. If a road jams or the
destination fills up, another hospital may now be better.

But a crew that is told to turn around every two minutes will stop trusting the system.
So it reroutes only when:

- the gain is at least **3 minutes and 15% of the time left**, and
- the ambulance is **not within 3 minutes of arriving**.

There is one exception: if the destination stops accepting ambulances, it reroutes at
once.

The crew can always overrule the system. After that it stays quiet unless their chosen
hospital closes.

### 6. The hospital is part of the conversation

The moment a hospital is chosen, it is sent a short message: who is coming, how urgent,
the vital signs, what they need, and when they will arrive. From its own screen, the
hospital can answer in three ways:

- **We are ready.** The crew and the dispatcher both see it.
- **Cannot take this patient.** The ambulance is sent to the next best hospital at
  once, and this hospital is not offered that patient again.
- **A service is out of action** (the cath lab, say). Only patients who need that
  service are sent elsewhere. Everyone else can still come.

This matters because the system's knowledge of a hospital is always a little out of
date. The hospital itself is the one place that knows the truth.

## A worked example (the guided demo)

A 58-year-old man has crushing chest pain and low oxygen. Urgency: level 1.

| Hospital | Drive | Wait | Transfer risk | Total |
|---|---|---|---|---|
| Shubham Family Hospital (nearest) | 4 min | | | ruled out: no cath lab |
| **Aarogya Institute of Medical Sciences** | 11 min | 3 min | 0 min | **14 min** |
| Dhanvantari General Hospital | 18 min | 0 min | 0 min | 18 min |

MedRoute sends him to Aarogya: 14 minutes.

What would "nearest hospital" have cost? Drive 4 minutes, discover they cannot treat a
heart attack, arrange a transfer (30 minutes), then drive on to a hospital with a cath
lab (about 14 more). **48 minutes instead of 14.** That is the "about 34 min sooner" on
the green card.

Then the demo takes Aarogya's cath lab out of action while the ambulance is on the
road. The system reacts at once and reroutes to Dhanvantari, with the reason shown.
Aarogya stays open for every patient who does not need a cath lab.

On the Dispatch screen this comparison is drawn as a race: two lanes on the same clock,
one for the real patient and one for the patient the nearest-hospital rule would have
produced. The second lane never happens. It is worked out from the numbers above and
played forward so the difference can be watched instead of read.

## The two machine-learning models

| | Urgency model | Load forecaster |
|---|---|---|
| Question | How urgent is this patient, 1 to 5? | How full will this emergency department be in 5 to 60 minutes? |
| Method | XGBoost classifier | XGBoost regressor |
| Trained on | 40,686 real emergency visits (US CDC, NHAMCS, 2018 to 2022) | 96,000 moments from the simulator |
| Tested on | Visits it never saw | Simulated days it never saw |
| How good | Agrees with the nurse on about 55% of visits | Error of 0.092, against 0.109 for "assume nothing changes" |

**Be honest about the urgency model.** 55% sounds low, and it is modest. Always
answering "level 3" would score about 51%, because half of all patients are level 3. So
on plain accuracy the model is only a little ahead of a constant guess. The rule-based
score alone gets about 30%. The model's real advantage is that it under-rates far fewer
patients: about 1 in 5, against roughly 1 in 2 for the rules. Triage from vital signs
alone is hard even for people; nurses also see and talk to the patient. That is why the
model is one input with safety rules on top, never the last word.

**Why forecast load at all?** Hospital status reports are a few minutes old by the time
they arrive, and the ambulance takes more minutes to get there. Using a stale number as
if it were the future is the mistake the forecaster corrects.

## How we know it works: the simulator

There is no way to test this on real ambulances, so the project includes a simulator: a
city with 12 hospitals on New Delhi's real road network, patients arriving through the
day, queues building and clearing, ICU beds filling, traffic changing.

Six ways of choosing a hospital were each run through **the same** emergencies:

1. Nearest hospital.
2. Nearest hospital that can treat the patient.
3. MedRoute using the last reported load.
4. MedRoute using the usual daily pattern.
5. MedRoute using the trained forecast.
6. An "oracle" that knows the future. It cannot exist; it shows the best possible.

Each was run 30 times with different random seeds, in three scenarios: normal days, a
mass-casualty incident, and the largest hospital closed for ten hours.

| Normal days | Time to the right care |
|---|---|
| Nearest hospital | 31.3 minutes |
| Nearest capable hospital | 26.2 minutes |
| MedRoute, trained forecast | **11.5 minutes** |
| Oracle | 9.0 minutes |

MedRoute closes most of the gap between the simple rule and the impossible ideal.

## Questions you may be asked

**Is the data real?**
The road network is real (OpenStreetMap). The triage records used to train the urgency
model are real. Everything else is simulated: the hospitals' names and capacities are
invented on purpose, so the project never appears to state facts about a real hospital.

**Why not just use Google Maps?**
Maps answers "how long is the drive?". That is one of three numbers. It knows nothing
about whether the hospital can treat the patient, how long the queue is, or whether
there is an ICU bed.

**Where is the AI?**
In three places. The urgency model and the load forecaster are trained machine-learning
models. The decision itself is an optimisation over their outputs. Optionally, Google's
Gemini rewords the explanations; it never makes the decision, and every sentence it
writes is checked against the real numbers and discarded if it changed one.

**Why is the decision a formula and not a neural network?**
Because someone's life depends on it and the crew must be able to see why. A formula in
minutes can be read, checked and argued with. A black box cannot.

**What if the model is wrong?**
Safety rules override it upwards. Hospitals that lack something essential are ruled out
by a fixed table, not by a model. And the crew can overrule everything.

**What if the hospital data is out of date?**
It always is, a little. The simulator delays every status report by 10 minutes on
purpose, and the Results screen shows what happens as that delay grows. The forecaster
exists for this reason.

**Does it reroute too much?**
The threshold rule gives about a third as many destination changes as "switch whenever
anything looks better", for almost the same time to care.

**What are the limits?**
The city is simulated, so the results compare policies under assumptions; they do not
predict real streets. Time to care is not the same as patient outcome. A longer drive
keeps an ambulance busy for longer, and the effect of that on the next patient is not
modelled. Real use would need clinical validation, verified live data, regulatory review
and a clinician in charge.

**What would you do next?**
Connect real hospital bed feeds, validate the urgency model on local ambulance records,
model the whole fleet rather than one ambulance at a time, and run a trial alongside
real dispatchers without acting on its advice.

## What each technology is for

| Technology | Its job here |
|---|---|
| Python, FastAPI | The server: runs the decision logic and answers the dashboard |
| XGBoost | The two trained models |
| NumPy, SciPy | The road network and shortest routes (Dijkstra's algorithm) |
| SQLite | The permanent record of every decision |
| React, TypeScript | The dashboard |
| Leaflet | The map, drawn from the project's own road data |
| Tailwind CSS | Styling |
| pytest, Vitest, Playwright | Automated tests of the logic, the screens and the whole app |
| Gemini (optional) | Rewording explanations and answering free-form questions |

## Words you may need

- **Triage**: deciding how urgently a patient needs treatment.
- **Acuity**: the urgency level, 1 (immediate) to 5 (non-urgent).
- **NEWS2**: National Early Warning Score 2. Points for abnormal vital signs; 7 or more
  is an emergency.
- **Cath lab**: where a blocked heart artery is opened. Essential for a heart attack.
- **ICU**: intensive care unit.
- **Load**: how full an emergency department is. 100% means every treatment bay is in
  use; above that, people are waiting.
- **Transfer**: moving a patient from one hospital to another because the first could
  not treat them.
- **Oracle**: an imaginary decision-maker that knows the future, used as the upper
  limit in the comparison.
- **Confidence interval**: the "± 0.3" after a result. Run the experiment again and the
  answer should land within that range 95% of the time.
