/**
 * Unit tests for the pure logic (no database, no network).
 *   npm test          (from the project root or server/)
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { requirementFor } from '../src/agents/dispatch/requirements';
import { blockageAffectsTrip, chooseClearRoute } from '../src/agents/routing/rerouting';
import type { Route } from '../src/agents/routing/routingAgent';
import { findKnownLocality } from '../src/agents/triage/locator';
import { classifyWithRules, looksLikeEmergency } from '../src/agents/triage/ruleClassifier';
import { isTrusted } from '../src/agents/triage/types';
import { agingPointsFor, computeUrgency } from '../src/agents/triage/urgency';
import { distanceToPathMeters, straightLineMeters } from '../src/utils/geo';
import { htmlToText, textKey } from '../src/utils/text';

describe('urgency score', () => {
  test('severity, type and extra reports add up as documented', () => {
    // severity 4 flood with 3 reports = 60 + 10 + 4 = 74
    const u = computeUrgency({ severity: 4, type: 'flood', reportCount: 3 });
    assert.equal(u.score, 74);
    assert.equal(u.reason, 'Severity 4 gives 60 pts, incident type gives 10 pts, 2 confirming reports add 4 pts.');
  });

  test('extra reports give at most 10 points', () => {
    assert.equal(computeUrgency({ severity: 1, type: 'other', reportCount: 50 }).score, 15 + 3 + 10);
  });

  test('aging and a commander change are included and explained', () => {
    const u = computeUrgency({ severity: 2, type: 'road_blockage', reportCount: 1, agingPoints: 6, adjustment: -5 });
    assert.equal(u.score, 30 + 5 + 6 - 5);
    assert.match(u.reason, /waiting for a unit adds 6 pts/);
    assert.match(u.reason, /a commander removed 5 pts/);
  });

  test('the score stays between 0 and 100', () => {
    assert.equal(computeUrgency({ severity: 5, type: 'fire', reportCount: 9, agingPoints: 20, adjustment: 30 }).score, 100);
    assert.equal(computeUrgency({ severity: 1, type: 'other', reportCount: 1, adjustment: -30 }).score, 0);
  });

  test('aging grows in steps and stops at the maximum', () => {
    assert.equal(agingPointsFor(9, 10, 2, 20), 0);
    assert.equal(agingPointsFor(25, 10, 2, 20), 4);
    assert.equal(agingPointsFor(500, 10, 2, 20), 20);
  });
});

describe('keyword classifier (fallback)', () => {
  test('recognises a flood and raises severity for people at risk', () => {
    const c = classifyWithRules('Water entered houses, waist deep, elderly people and children are trapped');
    assert.equal(c.type, 'flood');
    assert.equal(c.severity, 5); // base 3, +1 for any escalation word, +1 more for 3 of them (trapped, elderly, children)
    assert.ok(c.confidence <= 0.5, 'keyword results are never confident');
  });

  test('ties go to the more life-threatening type', () => {
    // one fire keyword and one flood keyword: fire wins
    assert.equal(classifyWithRules('smoke seen near the flooded street').type, 'fire');
  });

  test('no keywords means "other" with low confidence', () => {
    const c = classifyWithRules('Lovely evening in the city');
    assert.equal(c.type, 'other');
    assert.equal(c.confidence, 0.2);
  });

  test('relevance: chatter is not an emergency, a cry for help is', () => {
    assert.equal(looksLikeEmergency('Chennai rains are something else today! Stay safe everyone'), false);
    assert.equal(looksLikeEmergency('Please help us, we are stuck'), true);
    assert.equal(looksLikeEmergency('Huge tree fell across the road'), true);
  });

  test('control-room and weather reports are trusted, social media is not', () => {
    assert.equal(isTrusted('control room'), true);
    assert.equal(isTrusted('weather alert'), true);
    assert.equal(isTrusted('social media'), false);
  });
});

describe('location finder', () => {
  test('finds known localities, including other spellings', () => {
    assert.equal(findKnownLocality('Water in T Nagar near Usman Road'), 'tNagar');
    assert.equal(findKnownLocality('flooding at K.K. Nagar'), 'kkNagar');
    assert.equal(findKnownLocality('help needed in VELACHERY'), 'velachery');
  });

  test('takes the first place mentioned, and needs whole words', () => {
    assert.equal(findKnownLocality('From Adyar we moved to Saidapet'), 'adyar');
    assert.equal(findKnownLocality('Annanagarabc is not a place'), null);
    assert.equal(findKnownLocality('no place named here'), null);
  });
});

describe('text helpers', () => {
  test('Mastodon HTML becomes plain text', () => {
    const html = '<p>Water &amp; mud in <a href="x">#ChennaiRains</a></p><p>Help&#33;</p>';
    assert.equal(htmlToText(html), 'Water & mud in #ChennaiRains\nHelp!');
  });

  test('reposts with different punctuation or links give the same key', () => {
    assert.equal(
      textKey('Water entered houses!! https://t.co/abc #ChennaiRains'),
      textKey('water entered houses #chennairains'),
    );
  });
});

describe('geometry', () => {
  test('straight-line distance is about 111 km per degree of latitude', () => {
    const d = straightLineMeters({ lat: 13, lng: 80 }, { lat: 14, lng: 80 });
    assert.ok(Math.abs(d - 111_195) < 200);
  });

  test('distance to a path measures to the nearest segment, not just its corners', () => {
    const path: [number, number][] = [[13.0, 80.0], [13.0, 80.02]]; // ~2.2 km east-west line
    const onLine = distanceToPathMeters({ lat: 13.0, lng: 80.01 }, path);
    const north = distanceToPathMeters({ lat: 13.001, lng: 80.01 }, path); // ~111 m north of the middle
    assert.ok(onLine < 1);
    assert.ok(Math.abs(north - 111) < 3);
  });
});

describe('re-routing rule', () => {
  const from = { lat: 13.0, lng: 80.0 };
  const to = { lat: 13.0, lng: 80.04 };
  const straight: Route = { durationSeconds: 300, distanceMeters: 4300, source: 'osrm', path: [[13.0, 80.0], [13.0, 80.04]] };
  const detour: Route = {
    durationSeconds: 420,
    distanceMeters: 5200,
    source: 'osrm',
    path: [[13.0, 80.0], [13.01, 80.0], [13.01, 80.04], [13.0, 80.04]],
  };
  const blockage = { lat: 13.0, lng: 80.02 }; // on the straight road, ~1.1 km north of the detour

  test('switches to the fastest route that keeps clear of the blockage', () => {
    const choice = chooseClearRoute([straight, detour], [blockage], from, to, 200);
    assert.equal(choice.route, detour);
    assert.equal(choice.blocked, false);
  });

  test('reports "blocked" when no option keeps clear', () => {
    const choice = chooseClearRoute([straight], [blockage], from, to, 200);
    assert.equal(choice.route, straight);
    assert.equal(choice.blocked, true);
  });

  test('ignores a blockage at the destination (no route can avoid it)', () => {
    const atDestination = { lat: 13.0, lng: 80.0399 };
    assert.equal(chooseClearRoute([straight], [atDestination], from, to, 200).blocked, false);
    assert.equal(blockageAffectsTrip(atDestination, straight.path, from, to, 200), false);
    assert.equal(blockageAffectsTrip(blockage, straight.path, from, to, 200), true);
  });
});

describe('unit requirements', () => {
  test('each incident type asks for the right kind of unit', () => {
    assert.deepEqual(requirementFor('flood', 3), { types: ['personnel'], capabilities: ['water_rescue'] });
    assert.deepEqual(requirementFor('supply_shortage', 2), { types: ['supply_truck'], capabilities: ['food_and_water'] });
  });

  test('advanced life support only for severe medical emergencies', () => {
    assert.deepEqual(requirementFor('medical', 3).capabilities, []);
    assert.deepEqual(requirementFor('medical', 4).capabilities, ['advanced_life_support']);
  });
});
