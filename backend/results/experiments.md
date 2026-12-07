# MedRoute AI: experiment results

Generated 2026-11-14T23:48:24+00:00. City: New Delhi, 12 hospitals. 30 seeds per policy and scenario; each run simulates 3 days and measures the last 2. Values are the mean across seeds ± the half-width of the 95% confidence interval. All data is simulated.

## Main comparison

### Normal days

| Policy | Time to care, mean (min) | Time to care, 95th pct (min) | Critical in care ≤30 min (%) | Needed a transfer (%) | Arrived at a full ED (%) | Transport time (min) |
|---|---|---|---|---|---|---|
| Nearest hospital | 31.3 ± 1.6 | 94.3 ± 9.3 | 40.5 ± 1.7 | 21.5 ± 0.6 | 44.3 ± 1.8 | 5.6 ± 0.0 |
| Nearest capable hospital | 26.2 ± 1.6 | 94.0 ± 9.8 | 89.7 ± 1.4 | 5.9 ± 0.3 | 45.9 ± 1.7 | 6.5 ± 0.0 |
| MedRoute, last-known load | 11.7 ± 0.3 | 29.2 ± 1.6 | 97.3 ± 0.6 | 1.8 ± 0.2 | 25.7 ± 1.1 | 8.5 ± 0.1 |
| MedRoute, seasonal forecast | 11.7 ± 0.3 | 29.7 ± 1.8 | 97.1 ± 0.6 | 1.9 ± 0.2 | 25.8 ± 1.2 | 8.5 ± 0.1 |
| MedRoute, ML forecast | 11.5 ± 0.3 | 28.4 ± 1.6 | 97.0 ± 0.7 | 1.9 ± 0.2 | 25.9 ± 1.3 | 8.4 ± 0.1 |
| Oracle (perfect foresight) | 9.0 ± 0.2 | 19.0 ± 0.6 | 99.4 ± 0.3 | 0.1 ± 0.1 | 29.9 ± 1.5 | 7.8 ± 0.1 |

### Mass-casualty incident

| Policy | Time to care, mean (min) | Time to care, 95th pct (min) | Critical in care ≤30 min (%) | Needed a transfer (%) | Arrived at a full ED (%) | Transport time (min) |
|---|---|---|---|---|---|---|
| Nearest hospital | 47.1 ± 2.9 | 209.2 ± 16.6 | 43.3 ± 2.0 | 20.8 ± 0.6 | 50.0 ± 1.9 | 5.6 ± 0.0 |
| Nearest capable hospital | 42.8 ± 3.0 | 213.0 ± 16.1 | 85.6 ± 1.6 | 6.0 ± 0.4 | 51.9 ± 1.9 | 6.4 ± 0.0 |
| MedRoute, last-known load | 14.6 ± 0.5 | 41.8 ± 2.6 | 93.0 ± 1.1 | 2.3 ± 0.3 | 31.2 ± 1.3 | 8.8 ± 0.1 |
| MedRoute, seasonal forecast | 14.4 ± 0.5 | 41.6 ± 2.6 | 92.7 ± 1.1 | 2.3 ± 0.3 | 31.5 ± 1.4 | 8.8 ± 0.1 |
| MedRoute, ML forecast | 13.5 ± 0.4 | 37.5 ± 2.4 | 93.1 ± 1.1 | 2.3 ± 0.2 | 31.4 ± 1.4 | 8.8 ± 0.1 |
| Oracle (perfect foresight) | 10.9 ± 0.3 | 23.9 ± 1.1 | 97.6 ± 0.7 | 0.2 ± 0.1 | 35.2 ± 1.5 | 8.2 ± 0.1 |

### Largest hospital closed for 10 hours

| Policy | Time to care, mean (min) | Time to care, 95th pct (min) | Critical in care ≤30 min (%) | Needed a transfer (%) | Arrived at a full ED (%) | Transport time (min) |
|---|---|---|---|---|---|---|
| Nearest hospital | 35.5 ± 2.0 | 116.6 ± 11.5 | 37.5 ± 1.5 | 22.5 ± 0.6 | 46.0 ± 1.7 | 5.7 ± 0.0 |
| Nearest capable hospital | 29.8 ± 1.9 | 113.5 ± 11.1 | 89.1 ± 1.4 | 6.3 ± 0.3 | 46.4 ± 1.7 | 6.7 ± 0.0 |
| MedRoute, last-known load | 12.5 ± 0.4 | 32.8 ± 2.0 | 96.9 ± 0.6 | 2.0 ± 0.2 | 26.5 ± 1.2 | 8.8 ± 0.1 |
| MedRoute, seasonal forecast | 12.6 ± 0.4 | 34.0 ± 2.1 | 96.7 ± 0.6 | 2.0 ± 0.2 | 26.4 ± 1.3 | 8.8 ± 0.1 |
| MedRoute, ML forecast | 12.2 ± 0.3 | 31.1 ± 1.7 | 96.6 ± 0.6 | 2.0 ± 0.2 | 26.6 ± 1.3 | 8.7 ± 0.1 |
| Oracle (perfect foresight) | 9.7 ± 0.3 | 21.3 ± 0.8 | 99.4 ± 0.2 | 0.1 ± 0.0 | 30.5 ± 1.6 | 8.2 ± 0.1 |

## Change in mean time to care versus the nearest-hospital policy

Paired by seed: every policy faced the same emergencies. Negative is faster.

| Policy | Normal days | Mass-casualty incident | Largest hospital closed for 10 hours |
|---|---|---|---|
| Nearest capable hospital | -5.1 ± 0.3 | -4.3 ± 0.8 | -5.7 ± 0.4 |
| MedRoute, last-known load | -19.6 ± 1.5 | -32.5 ± 2.8 | -23.0 ± 1.8 |
| MedRoute, seasonal forecast | -19.5 ± 1.5 | -32.7 ± 2.7 | -22.9 ± 1.8 |
| MedRoute, ML forecast | -19.8 ± 1.5 | -33.6 ± 2.7 | -23.3 ± 1.8 |
| Oracle (perfect foresight) | -22.2 ± 1.5 | -36.2 ± 2.8 | -25.8 ± 1.8 |

## Sensitivity to assumptions

### How old the hospital status reports are (minutes): Normal days

Mean time to care (min).

| Policy | 0 | 5 | 10 | 15 | 30 |
|---|---|---|---|---|---|
| MedRoute, last-known load | 10.9 ± 0.4 | 11.2 ± 0.5 | 11.6 ± 0.5 | 11.9 ± 0.5 | 13.0 ± 0.7 |
| MedRoute, seasonal forecast | 11.0 ± 0.4 | 11.2 ± 0.4 | 11.5 ± 0.5 | 11.8 ± 0.5 | 13.0 ± 0.6 |
| MedRoute, ML forecast | 10.9 ± 0.4 | 11.1 ± 0.4 | 11.4 ± 0.5 | 11.4 ± 0.4 | 12.1 ± 0.5 |
| Nearest capable hospital | 26.0 ± 2.6 | 26.0 ± 2.6 | 26.0 ± 2.6 | 26.0 ± 2.6 | 26.0 ± 2.6 |

### How old the hospital status reports are (minutes): Mass-casualty incident

Mean time to care (min).

| Policy | 0 | 5 | 10 | 15 | 30 |
|---|---|---|---|---|---|
| MedRoute, last-known load | 13.2 ± 0.7 | 13.6 ± 0.6 | 14.7 ± 0.9 | 15.1 ± 0.9 | 16.9 ± 1.3 |
| MedRoute, seasonal forecast | 13.3 ± 0.7 | 13.7 ± 0.7 | 14.6 ± 0.8 | 14.8 ± 0.7 | 16.9 ± 1.4 |
| MedRoute, ML forecast | 13.1 ± 0.6 | 13.4 ± 0.6 | 13.6 ± 0.7 | 13.8 ± 0.7 | 14.3 ± 0.9 |
| Nearest capable hospital | 43.7 ± 5.0 | 43.8 ± 5.0 | 43.8 ± 5.0 | 43.8 ± 5.0 | 43.9 ± 5.0 |

### Rule for changing destination mid-journey: Mass-casualty incident

Mean time to care (min).

| Policy | Never switch | Switch for any gain | Threshold (default) |
|---|---|---|---|
| MedRoute, ML forecast | 13.7 ± 0.7 | 13.3 ± 0.7 | 13.6 ± 0.7 |

### Rule for changing destination mid-journey: Largest hospital closed for 10 hours

Mean time to care (min).

| Policy | Never switch | Switch for any gain | Threshold (default) |
|---|---|---|---|
| MedRoute, ML forecast | 12.1 ± 0.6 | 12.1 ± 0.5 | 12.1 ± 0.5 |

### Minutes lost arranging a transfer: Normal days

Mean time to care (min).

| Policy | 15 | 30 | 60 |
|---|---|---|---|
| Nearest hospital | 27.9 ± 2.6 | 31.0 ± 2.6 | 37.0 ± 2.7 |
| Nearest capable hospital | 25.2 ± 2.6 | 26.0 ± 2.6 | 27.7 ± 2.6 |
| MedRoute, ML forecast | 11.1 ± 0.5 | 11.4 ± 0.5 | 11.5 ± 0.5 |

### Overall demand compared with normal: Normal days

Mean time to care (min).

| Policy | 80% | 100% | 120% |
|---|---|---|---|
| Nearest hospital | 15.9 ± 0.7 | 31.0 ± 2.6 | 76.0 ± 5.3 |
| Nearest capable hospital | 10.7 ± 0.5 | 26.0 ± 2.6 | 70.8 ± 5.0 |
| MedRoute, ML forecast | 8.3 ± 0.2 | 11.4 ± 0.5 | 30.2 ± 2.5 |
