"""Creates a SYNTHETIC (made-up) student dataset to practise and demonstrate the risk model.
No real student data is used anywhere in this folder.

Run:  python make_synthetic_data.py [number_of_rows]
"""
import csv
import os
import sys

import numpy as np

ROWS = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
SEED = 7
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'synthetic_students.csv')

rng = np.random.default_rng(SEED)

# Two hidden qualities that are never observed directly: academic ability and engagement.
ability = rng.normal(0.0, 1.0, ROWS)
engagement = 0.5 * ability + np.sqrt(0.75) * rng.normal(0.0, 1.0, ROWS)

# What a college can actually measure: noisy signals of those hidden qualities.
avg_marks = np.clip(62 + 14 * ability + rng.normal(0, 6, ROWS), 5, 98)
attendance = np.clip(78 + 11 * engagement + rng.normal(0, 5, ROWS), 20, 100)
trend = np.clip(2.0 * engagement + rng.normal(0, 3, ROWS), -15, 15)
failed = np.clip(rng.poisson(np.exp(-1.2 - 1.0 * ability)), 0, 8)

# The outcome to warn about is only loosely tied to those signals, so no model can be perfect.
risk_score = -(ability + 0.9 * engagement) + rng.normal(0, 1.0, ROWS)
at_risk = (risk_score > 1.5).astype(int)

with open(OUT, 'w', newline='') as handle:
    writer = csv.writer(handle)
    writer.writerow(['avg_marks_pct', 'marks_trend_pp', 'attendance_pct', 'failed_subjects', 'at_risk'])
    for i in range(ROWS):
        writer.writerow([
            round(float(avg_marks[i]), 2),
            round(float(trend[i]), 2),
            round(float(attendance[i]), 2),
            int(failed[i]),
            int(at_risk[i]),
        ])

print('Wrote %d synthetic students to %s' % (ROWS, OUT))
print('Share labelled at risk: %.1f%%' % (100.0 * at_risk.mean()))