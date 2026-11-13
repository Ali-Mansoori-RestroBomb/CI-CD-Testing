import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { judgeDay } from './opsJudge.service.js';

const RID = '650000000000000000000001';
const YMD = '2026-10-20';
const sid = (n) => `65000000000000000000010${n}`;
const roster = [
  { staffId: sid(1), name: 'Mona', role: 'manager' },
  { staffId: sid(2), name: 'Manu', role: 'manager' },
  { staffId: sid(3), name: 'Kiran', role: 'kitchen' },
];
const roleItem = (over = {}) => ({
  source: 'checklist', ymd: YMD, key: 'k1', label: 'Clean grill', category: 'Hygiene',
  assignee: { kind: 'role', role: 'manager' }, state: 'pending', doerId: null, doerName: '',
  photoUrls: [], ...over,
});
const judge = (items, att = new Map(), r = roster) =>
  judgeDay({ ymd: YMD, items, roster: r, attendance: att, restaurantId: RID });

describe('judgeDay', () => {
  it('person checklist line ticked is done', () => {
    const out = judge([roleItem({ assignee: { kind: 'staff', staffId: sid(1) }, state: 'done', doerId: sid(1), doerName: 'Mona' })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].outcome, 'done');
    assert.equal(out[0].staffId, sid(1));
  });
  it('person task submitted after due is late', () => {
    // due 18:00 IST = 12:30Z; submitted 13:00Z
    const out = judge([roleItem({
      source: 'task', assignee: { kind: 'staff', staffId: sid(1) }, state: 'done',
      doerId: sid(1), dueYmd: YMD, dueTime: '18:00', submittedAt: new Date('2026-10-20T13:00:00Z'),
    })]);
    assert.equal(out[0].outcome, 'late');
  });
  it('person task submitted before due is done; no dueTime means end of day', () => {
    const base = { source: 'task', assignee: { kind: 'staff', staffId: sid(1) }, state: 'done', doerId: sid(1), dueYmd: YMD };
    assert.equal(judge([roleItem({ ...base, dueTime: '18:00', submittedAt: new Date('2026-10-20T12:00:00Z') })])[0].outcome, 'done');
    assert.equal(judge([roleItem({ ...base, submittedAt: new Date('2026-10-20T18:00:00Z') })])[0].outcome, 'done');
    assert.equal(judge([roleItem({ ...base, submittedAt: new Date('2026-10-20T18:31:00Z') })])[0].outcome, 'late');
  });
  it('person item not done is missed with roster name', () => {
    const out = judge([roleItem({ assignee: { kind: 'staff', staffId: sid(2) } })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].outcome, 'missed');
    assert.equal(out[0].staffName, 'Manu');
  });
  it('role item not done charges every manager, not kitchen', () => {
    const out = judge([roleItem()]);
    assert.deepEqual(out.map((o) => o.staffId).sort(), [sid(1), sid(2)]);
    assert.ok(out.every((o) => o.outcome === 'missed' && !o.unowned));
  });
  it('one manager on weekly_off is not charged', () => {
    const out = judge([roleItem()], new Map([[sid(1), 'weekly_off']]));
    assert.deepEqual(out.map((o) => o.staffId), [sid(2)]);
  });
  it('whole role off gives one unowned row', () => {
    const out = judge([roleItem()], new Map([[sid(1), 'leave'], [sid(2), 'absent']]));
    assert.equal(out.length, 1);
    assert.equal(out[0].staffId, null);
    assert.equal(out[0].outcome, 'missed');
    assert.equal(out[0].unowned, true);
  });
  it('role item done by staff charges only the doer', () => {
    const out = judge([roleItem({ state: 'done', doerId: sid(2), doerName: 'Manu' })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].staffId, sid(2));
    assert.equal(out[0].outcome, 'done');
  });
  it('done by the owner login produces no row', () => {
    assert.deepEqual(judge([roleItem({ state: 'done', doerId: RID, doerName: 'Owner' })]), []);
  });
  it('item with no role not done is one unowned row', () => {
    const out = judge([roleItem({ assignee: { kind: 'role' } })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].unowned, true);
    assert.equal(out[0].staffId, null);
  });
  it('never_fired produces nothing', () => {
    assert.deepEqual(judge([roleItem({ state: 'never_fired' })]), []);
  });
  it('each flag is charged to the submitter at that time, not the latest', () => {
    const out = judge([roleItem({
      source: 'task', assignee: { kind: 'staff', staffId: sid(3) }, state: 'done',
      doerId: sid(2), doerName: 'Manu', dueYmd: YMD, submittedAt: new Date('2026-10-20T10:00:00Z'),
      // 19:00Z on the 20th = 00:30 IST on the 21st (not the judged day)
      flagHistory: [
        { at: new Date('2026-10-20T08:00:00Z'), submitterId: sid(1), submitterName: 'Mona' },
        { at: new Date('2026-10-20T11:00:00Z'), submitterId: sid(3), submitterName: 'Kiran' },
        { at: new Date('2026-10-20T19:00:00Z'), submitterId: sid(3), submitterName: 'Kiran' },
      ],
    })]);
    const sb = out.filter((o) => o.outcome === 'sent_back');
    assert.deepEqual(sb.map((o) => o.flagNo), [1, 2]);
    assert.deepEqual(sb.map((o) => o.staffId), [sid(1), sid(3)]);
    assert.ok(sb.every((o) => o.ymd === YMD));
    assert.equal(out.filter((o) => o.outcome !== 'sent_back').length, 1);
  });
  it('person item done by the owner login produces no row', () => {
    assert.deepEqual(judge([roleItem({ assignee: { kind: 'staff', staffId: sid(1) }, state: 'done', doerId: RID })]), []);
  });
  it('undone item for a person not on the roster is one unowned missed row', () => {
    const out = judge([roleItem({ assignee: { kind: 'staff', staffId: sid(9), role: 'cook' } })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].unowned, true);
    assert.equal(out[0].staffId, null);
    assert.equal(out[0].role, 'cook');
  });
  it('item for an off-roster assignee done by rostered staff credits the doer', () => {
    const out = judge([roleItem({ assignee: { kind: 'staff', staffId: sid(9) }, state: 'done', doerId: sid(2), doerName: 'Manu' })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].staffId, sid(2));
    assert.equal(out[0].outcome, 'done');
  });
  it('person item not done while the person is off is unowned; done still counts', () => {
    const att = new Map([[sid(1), 'leave']]);
    const out = judge([roleItem({ assignee: { kind: 'staff', staffId: sid(1) } })], att);
    assert.equal(out.length, 1);
    assert.equal(out[0].unowned, true);
    assert.equal(out[0].staffId, null);
    const d = judge([roleItem({ assignee: { kind: 'staff', staffId: sid(1) }, state: 'done', doerId: sid(1) })], att);
    assert.equal(d.length, 1);
    assert.equal(d[0].outcome, 'done');
    assert.equal(d[0].staffId, sid(1));
  });
  it('flags count only on their own day; an earlier-due task yields only its sent_back row', () => {
    const task = {
      source: 'task', ymd: YMD, assignee: { kind: 'staff', staffId: sid(3) }, state: 'done',
      doerId: sid(3), dueYmd: YMD, submittedAt: new Date('2026-10-20T10:00:00Z'),
      flagHistory: [{ at: new Date('2026-10-22T06:00:00Z'), submitterId: sid(3), submitterName: 'Kiran' }],
    };
    const on22 = judgeDay({ ymd: '2026-10-22', items: [roleItem(task)], roster, attendance: new Map(), restaurantId: RID });
    assert.equal(on22.length, 1);
    assert.equal(on22[0].outcome, 'sent_back');
    assert.equal(on22[0].ymd, '2026-10-22');
    const on20 = judge([roleItem(task)]);
    assert.deepEqual(on20.map((o) => o.outcome), ['done']);
  });
  it('manager with no attendance entry is on duty', () => {
    const out = judge([roleItem()], new Map([[sid(3), 'present']]));
    assert.equal(out.length, 2);
  });
});
