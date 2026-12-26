# Detection benchmark

This compares the live rule with Isolation Forest on **synthetic** data. It says nothing yet about real services. Run it with `pip install -r requirements.txt` and `python evaluate.py`.

Each series has 14 days of checks. The forest trains on the first 7 days, and both methods are scored on the last 7. There are four shapes and five seeds each. An alarm needs three slow checks in a row, so 2 is the shortest possible delay.

| Data | Method | Precision | Recall | F1 | False alarms a day | Median delay (checks) | Episodes caught |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Steady | Live rule | 1.0 | 0.546 | 0.706 | 0.0 | 2 | 19 of 38 |
| Steady | Isolation Forest | 0.998 | 0.946 | 0.971 | 0.0 | 2 | 36 of 38 |
| Daily | Live rule | 1.0 | 0.617 | 0.763 | 0.0 | 2 | 25 of 38 |
| Daily | Isolation Forest | 0.985 | 0.701 | 0.819 | 0.029 | 2 | 28 of 38 |
| Noisy | Live rule | 1.0 | 0.472 | 0.641 | 0.0 | 2 | 24 of 38 |
| Noisy | Isolation Forest | 1.0 | 0.454 | 0.624 | 0.0 | 2 | 22 of 38 |
| Cold | Live rule | 0.997 | 0.648 | 0.785 | 0.0 | 2 | 29 of 37 |
| Cold | Isolation Forest | 0.994 | 0.306 | 0.468 | 0.0 | 2 | 16 of 37 |
| All | Live rule | 0.999 | 0.572 | 0.727 | 0.0 | 2 | 97 of 151 |
| All | Isolation Forest | 0.994 | 0.598 | 0.747 | 0.007 | 2 | 102 of 151 |

## Reading it

The forest is slightly ahead overall (F1 0.747 against 0.727), mainly on steady series. It is worse on noisy series and much worse with cold starts, where it caught 16 of 37 episodes against 29. That is not a clear improvement, so it stays out of the live path.

Both methods miss many episodes. The rule caught 97 of 151. It ignores rises below 1.8 times the median by design, and its rolling baseline absorbs some long slowdowns. It raised almost no false alarms.

`parity.json` holds shared cases that keep this Python copy and the TypeScript rule identical. A unit test checks them.
