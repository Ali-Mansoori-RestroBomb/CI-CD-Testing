import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPeopleReport, peopleCsvRows } from './opsPeopleReport.service.js';

const R = 'r1';
let n = 0;
const out = (over = {}) => ({
  _id: `o${++n}`, restaurantId: R, ymd: '2026-10-20', itemKey: `k${n}`, label: `Item ${n}`,
  staffId: 's1', staffName: 'Ramesh', role: 'cashier', outcome: 'done', unowned: false,
  photoUrls: [], doneAt: null, ...over,
});

test('rate counts late as done; sent_back and missed are not done', () => {
  const rep = buildPeopleReport({
    outcomes: [out(), out({ outcome: 'late' }), out({ outcome: 'missed' }), out({ outcome: 'sent_back' })],
    cases: [], adjustments: [],
  });
  const p = rep.people[0];
  assert.deepEqual([p.done, p.late, p.missed, p.sentBack, p.owed], [1, 1, 1, 1, 4]);
  assert.equal(p.rate, 50);
});

test('unowned rows land in noOneToCharge only', () => {
  const rep = buildPeopleReport({
    outcomes: [out({ staffId: null, staffName: '', unowned: true, outcome: 'missed', role: 'kitchen', label: 'Grill' })],
    cases: [], adjustments: [],
  });
  assert.equal(rep.people.length, 0);
  assert.deepEqual(rep.noOneToCharge, [{ ymd: '2026-10-20', label: 'Grill', role: 'kitchen', restaurantId: R, outcome: 'missed' }]);
});

test('people sorted worst rate first', () => {
  const rep = buildPeopleReport({
    outcomes: [
      out({ staffId: 'a', staffName: 'Good' }),
      out({ staffId: 'b', staffName: 'Bad', outcome: 'missed' }),
    ],
    cases: [], adjustments: [],
  });
  assert.deepEqual(rep.people.map((p) => p.name), ['Bad', 'Good']);
});

test('penalties/incentives sum APPLIED cases with evidence in range; unsettled is all-time applied penalty money', () => {
  const o1 = out({ outcome: 'missed' });
  const c = (over) => ({
    _id: `c${++n}`, staffId: 's1', effect: 'penalty', status: 'applied', proposedAmount: 100, amount: null,
    evidence: [{ outcomeId: 'x', ymd: '2026-10-20' }, { outcomeId: o1._id, ymd: '2026-10-21' }], ...over,
  });
  const cases = [
    c(), // 100 (amount null -> proposed)
    c({ amount: 40 }), // 40
    c({ status: 'waived' }), // ignored
    c({ status: 'pending' }), // ignored
    c({ effect: 'incentive', proposedAmount: 25 }), // incentive 25
    c({ evidence: [{ outcomeId: 'y', ymd: '2026-09-01' }] }), // out of range
  ];
  const adj = (over) => ({ staffId: 's1', kind: 'penalty', amount: 100, settledAt: null, payRunId: null, voided: { isVoided: false }, ...over });
  const rep = buildPeopleReport({
    outcomes: [o1], cases, range: { from: '2026-10-17', to: '2026-10-23' },
    adjustments: [adj(), adj({ amount: 40 }), adj({ settledAt: new Date() }), adj({ payRunId: 'p' }), adj({ voided: { isVoided: true } }), adj({ kind: 'incentive' })],
  });
  const p = rep.people[0];
  assert.equal(p.penalties, 140);
  assert.equal(p.incentives, 25);
  assert.equal(p.unsettled, 140);
  assert.equal(p.items[0].caseIds.length, 6 - 1); // all cases whose evidence names this outcome
});

test('applied case amount is attributed once to latest in-range evidence date', () => {
  const oct20 = out({ _id: 'o20', ymd: '2026-10-20', label: 'First evidence' });
  const oct22 = out({ _id: 'o22', ymd: '2026-10-22', label: 'Latest in range' });

  const cases = [
    {
      _id: 'case-boundary',
      staffId: 's1',
      effect: 'penalty',
      status: 'applied',
      amount: 300,
      evidence: [
        { outcomeId: 'o25', ymd: '2026-10-25' },
        { outcomeId: 'o20', ymd: '2026-10-20' },
      ],
    },
    {
      _id: 'case-incentive',
      staffId: 's1',
      effect: 'incentive',
      status: 'applied',
      amount: 75,
      evidence: [
        { outcomeId: 'o20', ymd: '2026-10-20' },
        { outcomeId: 'o22', ymd: '2026-10-22' },
      ],
    },
  ];

  const rep = buildPeopleReport({
    outcomes: [oct20, oct22],
    cases,
    adjustments: [],
    range: { from: '2026-10-17', to: '2026-10-23' },
  });

  const p = rep.people[0];
  const first = p.items.find((i) => i.ymd === '2026-10-20');
  const latest = p.items.find((i) => i.ymd === '2026-10-22');

  assert.equal(p.penalties, 300);
  assert.equal(p.incentives, 75);
  assert.equal(first.penalty, 300);
  assert.equal(first.incentive, 0);
  assert.equal(latest.penalty, 0);
  assert.equal(latest.incentive, 75);

  assert.deepEqual(first.caseAdjustments, [
    { caseId: 'case-boundary', effect: 'penalty', amount: 300 },
  ]);
  assert.deepEqual(latest.caseAdjustments, [
    { caseId: 'case-incentive', effect: 'incentive', amount: 75 },
  ]);

  assert.equal(p.items.reduce((sum, i) => sum + i.penalty, 0), p.penalties);
  assert.equal(p.items.reduce((sum, i) => sum + i.incentive, 0), p.incentives);
});


test('CSV: exports attributed case ID and amount, escapes commas, guards formulas', () => {
  const csvOutcome = out({
    _id: 'csv-outcome',
    label: 'Wipe, then "mop"',
    staffName: '=cmd()',
    outcome: 'late',
    doneAt: new Date('2026-10-20T10:00:00Z'),
  });

  const rep = buildPeopleReport({
    outcomes: [csvOutcome],
    cases: [{
      _id: 'csv-case',
      staffId: 's1',
      effect: 'penalty',
      status: 'applied',
      amount: 50,
      evidence: [{ outcomeId: 'csv-outcome', ymd: '2026-10-20' }],
    }],
    adjustments: [],
  });

  rep.people[0].branchName = 'Main';
  const rows = peopleCsvRows(rep);

  assert.deepEqual(rows[0], [
    'Date', 'Branch', 'Person', 'Role', 'Item', 'Outcome',
    'Done at', 'Case ID', 'Penalty ₹', 'Incentive ₹',
  ]);
  assert.equal(rows[1][1], 'Main');
  assert.equal(rows[1][4], 'Wipe, then "mop"');
  assert.equal(rows[1][2], "'=cmd()");
  assert.equal(rows[1][7], 'csv-case');
  assert.equal(rows[1][8], '50');
  assert.equal(rows[1][9], '');
});
