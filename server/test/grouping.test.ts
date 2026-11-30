/**
 * Unit test for grouping reports inside one batch (same rule as the
 * deduplication against existing incidents: same type within 500 m).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TriageResult } from '../src/agents/triage/types';
import { groupReports, type LocatedReport } from '../src/modules/batches/batch.service';

function located(id: number, type: TriageResult['type'], lat: number, lng: number): LocatedReport {
  return {
    report: { id, source: 'social_media', text: `report ${id}`, lat, lng, address: null, reportedAt: new Date(2026, 0, 1, 10, id) },
    triage: {
      ref: id, type, severity: 3, confidence: 0.9, title: `t${id}`, reason: '', relevant: true, locality: '',
      method: 'ai', needsReview: false,
    },
    lat,
    lng,
    address: null,
  };
}

test('same type within 500 m becomes one group; far away or another type does not', () => {
  const groups = groupReports([
    located(1, 'flood', 12.98, 80.22),
    located(2, 'flood', 12.9805, 80.2203), // ~60 m away: same event
    located(3, 'flood', 13.05, 80.22), // ~7.8 km away: another event
    located(4, 'fire', 12.9801, 80.2201), // same spot, different type
  ]);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].members.map((m) => m.report.id), [1, 2]);
});

test('"other" reports are never grouped, even at the same spot', () => {
  const groups = groupReports([located(1, 'other', 13, 80.2), located(2, 'other', 13, 80.2)]);
  assert.equal(groups.length, 2);
});
