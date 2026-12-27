"""Trains a small, explainable risk model (logistic regression) on the synthetic dataset and
exports it as JSON, so the Node server can score students with plain arithmetic.

Run:  python train_risk_model.py
"""
import csv
import datetime
import json
import os
import sys

import numpy as np
import sklearn
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_score, recall_score, roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'synthetic_students.csv')
MODEL_OUT = os.path.join(HERE, 'risk_model.json')
PARITY_OUT = os.path.join(HERE, 'parity_cases.json')

FEATURES = ['avg_marks_pct', 'marks_trend_pp', 'attendance_pct', 'failed_subjects']
PRETTY = {
    'avg_marks_pct': 'Average marks',
    'marks_trend_pp': 'Marks trend',
    'attendance_pct': 'Attendance',
    'failed_subjects': 'Failed subjects',
}
LEVELS = {'medium': 0.35, 'high': 0.65}

if not os.path.exists(DATA):
    sys.exit('Run make_synthetic_data.py first.')

with open(DATA, newline='') as handle:
    rows = list(csv.DictReader(handle))
X = np.array([[float(r[c]) for c in FEATURES] for r in rows])
y = np.array([int(r['at_risk']) for r in rows])

# Keep 25% of the students hidden during training, then test on them.
X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.25, random_state=42, stratify=y)

# Put every feature on the same scale (learned from the training data only).
scaler = StandardScaler().fit(X_train)
model = LogisticRegression(max_iter=1000, class_weight='balanced')
model.fit(scaler.transform(X_train), y_train)

proba = model.predict_proba(scaler.transform(X_test))[:, 1]
pred = (proba >= 0.5).astype(int)


def summarise(truth, guess, scores=None):
    tn, fp, fn, tp = confusion_matrix(truth, guess, labels=[0, 1]).ravel()
    out = {
        'accuracy': float(accuracy_score(truth, guess)),
        'precision': float(precision_score(truth, guess, zero_division=0)),
        'recall': float(recall_score(truth, guess, zero_division=0)),
        'f1': float(f1_score(truth, guess, zero_division=0)),
        'true_positive': int(tp),
        'false_positive': int(fp),
        'false_negative': int(fn),
        'true_negative': int(tn),
    }
    if scores is not None:
        out['roc_auc'] = float(roc_auc_score(truth, scores))
    return out


def line(label, m):
    return '%-34s accuracy %.3f  precision %.3f  recall %.3f  f1 %.3f' % (
        label, m['accuracy'], m['precision'], m['recall'], m['f1'])


model_metrics = summarise(y_test, pred, proba)
rule_metrics = summarise(y_test, ((X_test[:, 2] < 75) | (X_test[:, 0] < 50)).astype(int))
majority_metrics = summarise(y_test, np.zeros_like(y_test))

print('Students: %d train, %d test. Share at risk in test set: %.1f%%' % (len(y_train), len(y_test), 100.0 * y_test.mean()))
print('')
print(line('Logistic regression (our model)', model_metrics))
print(line('Simple rule (attendance<75 or marks<50)', rule_metrics))
print(line('Always say "not at risk"', majority_metrics))
print('')
print('Model ROC AUC on the test set: %.3f  (0.5 = guessing, 1.0 = perfect)' % model_metrics['roc_auc'])
print('Test-set counts: %d caught, %d missed, %d false alarms, %d correctly cleared' % (
    model_metrics['true_positive'], model_metrics['false_negative'],
    model_metrics['false_positive'], model_metrics['true_negative']))
print('')
print('What the model learned (positive = raises risk, in standard units):')
for name, coef in zip(FEATURES, model.coef_[0]):
    print('  %-16s %+.3f' % (PRETTY[name], coef))

payload = {
    'name': 'student-risk-logistic-regression',
    'version': 1,
    'note': 'Trained on SYNTHETIC data for demonstration. Not validated on real students.',
    'trained_at': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
    'sklearn_version': sklearn.__version__,
    'features': FEATURES,
    'labels': PRETTY,
    'mean': scaler.mean_.tolist(),
    'scale': scaler.scale_.tolist(),
    'coef': model.coef_[0].tolist(),
    'intercept': float(model.intercept_[0]),
    'levels': LEVELS,
    'metrics': {'model': model_metrics, 'rule_baseline': rule_metrics, 'majority_baseline': majority_metrics},
}
with open(MODEL_OUT, 'w') as handle:
    json.dump(payload, handle, indent=2)

# Known answers, so the Node scoring code can be proven to match scikit-learn.
sample = np.round(X_test[:25], 6)
sample_proba = model.predict_proba(scaler.transform(sample))[:, 1]
parity = [{'features': [float(v) for v in row], 'probability': float(p)} for row, p in zip(sample, sample_proba)]
with open(PARITY_OUT, 'w') as handle:
    json.dump(parity, handle, indent=2)

print('')
print('Saved %s and %s' % (os.path.basename(MODEL_OUT), os.path.basename(PARITY_OUT)))