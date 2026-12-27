'use strict';
// Scores a student with the exported risk model (ml/risk_model.json).
// The model is a logistic regression, so scoring is plain arithmetic and needs no Python on the server.
const fs = require('fs');
const path = require('path');

const MODEL_PATH = process.env.RISK_MODEL_PATH || path.join(__dirname, '..', 'ml', 'risk_model.json');
const PASS_PERCENT = 40;     // a mark below this share of the maximum counts as a failed subject (change to your college's rule)
const MIN_MARK_RECORDS = 2;  // fewest mark records needed before a student is scored
const MIN_CLASSES = 10;      // fewest attendance records needed before a student is scored
const LIMITS = {
  avg_marks_pct: [0, 100],
  marks_trend_pp: [-15, 15],
  attendance_pct: [0, 100],
  failed_subjects: [0, 8]
};

let model = null;
try {
  model = JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8'));
} catch (e) {
  console.error('[risk] model not loaded: ' + e.message);
}

function ready() { return !!model; }

function levelOf(p) {
  if (p >= model.levels.high) return 'High';
  if (p >= model.levels.medium) return 'Medium';
  return 'Low';
}

const REASONS = {
  avg_marks_pct: function (v) { return 'Low average marks (' + v.toFixed(0) + '%)'; },
  marks_trend_pp: function (v) { return 'Marks falling (' + v.toFixed(1) + ' points per semester)'; },
  attendance_pct: function (v) { return 'Low attendance (' + v.toFixed(0) + '%)'; },
  failed_subjects: function (v) { return 'Failed subjects (' + v.toFixed(0) + ')'; }
};

function scoreFeatures(values) {
  if (!model) return null;
  let z = model.intercept;
  const parts = [];
  model.features.forEach(function (name, i) {
    const lim = LIMITS[name] || [-Infinity, Infinity];
    const given = Number(values[name]);
    const x = Math.min(lim[1], Math.max(lim[0], Number.isFinite(given) ? given : model.mean[i]));
    const contribution = model.coef[i] * ((x - model.mean[i]) / model.scale[i]);
    z += contribution;
    parts.push({ name: name, value: x, contribution: contribution });
  });
  const probability = 1 / (1 + Math.exp(-z));
  const reasons = parts
    .filter(function (p) { return p.contribution > 0.2; })
    .sort(function (a, b) { return b.contribution - a.contribution; })
    .slice(0, 3)
    .map(function (p) { return REASONS[p.name] ? REASONS[p.name](p.value) : p.name; });
  return { probability: probability, level: levelOf(probability), reasons: reasons };
}

// Turns a student's raw mark rows and attendance totals into the four model inputs.
function featuresFromRecords(markRows, attendance) {
  const rows = markRows.map(function (r) {
    const max = Number(r.max_score);
    const got = Number(r.score);
    return (max > 0 && Number.isFinite(got)) ? { sem: Number(r.semester), pct: got / max * 100 } : null;
  }).filter(Boolean);
  const held = attendance ? Number(attendance.held) : 0;
  const present = attendance ? Number(attendance.present) : 0;

  const missing = [];
  if (rows.length < MIN_MARK_RECORDS) missing.push('Needs ' + MIN_MARK_RECORDS + ' mark records (has ' + rows.length + ')');
  if (held < MIN_CLASSES) missing.push('needs ' + MIN_CLASSES + ' attendance records (has ' + held + ')');
  if (missing.length) return { ok: false, missing: missing };

  const avg = rows.reduce(function (a, r) { return a + r.pct; }, 0) / rows.length;
  const failed = rows.filter(function (r) { return r.pct < PASS_PERCENT; }).length;

  const bySem = new Map();
  rows.forEach(function (r) {
    const e = bySem.get(r.sem) || { x: r.sem, sum: 0, n: 0 };
    e.sum += r.pct;
    e.n += 1;
    bySem.set(r.sem, e);
  });
  const points = Array.from(bySem.values()).map(function (e) { return { x: e.x, y: e.sum / e.n }; });
  let trend = 0;
  if (points.length >= 2) {
    const mx = points.reduce(function (a, p) { return a + p.x; }, 0) / points.length;
    const my = points.reduce(function (a, p) { return a + p.y; }, 0) / points.length;
    let sxx = 0;
    let sxy = 0;
    points.forEach(function (p) { sxx += (p.x - mx) * (p.x - mx); sxy += (p.x - mx) * (p.y - my); });
    trend = sxx ? sxy / sxx : 0;
  }
  return {
    ok: true,
    trendKnown: points.length >= 2,
    features: { avg_marks_pct: avg, marks_trend_pp: trend, attendance_pct: present / held * 100, failed_subjects: failed }
  };
}

function info() {
  return model ? { note: model.note, trainedAt: model.trained_at, metrics: model.metrics } : null;
}

module.exports = { ready: ready, scoreFeatures: scoreFeatures, featuresFromRecords: featuresFromRecords, info: info,
  PASS_PERCENT: PASS_PERCENT, MIN_MARK_RECORDS: MIN_MARK_RECORDS, MIN_CLASSES: MIN_CLASSES };