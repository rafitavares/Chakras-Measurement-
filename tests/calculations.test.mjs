// Sanity check for the method's calculations.
// Run with: node tests/calculations.test.mjs
// (This is just a manual check for developers; the published app never
// depends on Node at any point.)

import { computeVisitTotals, CHAKRA_ORDER } from '../js/calculations.js';

let failures = 0;

function assertClose(actual, expected, label) {
  const ok = Math.abs(actual - expected) < 1e-9;
  console.log(`${ok ? 'PASS' : 'FAIL'} - ${label}: expected ${expected}, got ${actual}`);
  if (!ok) failures++;
}

function assertEqual(actual, expected, label) {
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'} - ${label}: expected ${expected}, got ${actual}`);
  if (!ok) failures++;
}

// Example confirmed in the original spreadsheet (Treatments_Blanco_.numbers):
// 7=C, 6A=CCEL, 6B=CCEAS, 5A=C, 4A=C, 3A=C, 2A=CER,
// 5B=CEAS, 4B=C, 3B=CEL, 2B=C, 1=CC
// Expected: NEI=5.5, TNDC=6 (REASON/EMOTION/WILL totals no longer come from
// this fixed-score table — see Test 5 — so this case has no diameters set
// and they are expected to be 0)
const spinsExample = {
  '7': 'C',
  '6A': 'CCEL',
  '6B': 'CCEAS',
  '5A': 'C',
  '4A': 'C',
  '3A': 'C',
  '2A': 'CER',
  '5B': 'CEAS',
  '4B': 'C',
  '3B': 'CEL',
  '2B': 'C',
  '1': 'CC',
};

const result = computeVisitTotals(spinsExample);

console.log('\n== Test 1: original spreadsheet example ==');
assertClose(result.nei, 5.5, 'NEI');
assertEqual(result.tndc, 6, 'TNDC');
assertEqual(result.complete, true, 'Visit complete (12 chakras filled in)');
console.log('Dominant domain:', result.dominant, '| secondary:', result.secondary);

console.log('\n== Test 2: all perfect clockwise round (C), 2in diameter everywhere ==');
const allC = {};
const allCDiameters = {};
for (const ch of CHAKRA_ORDER) { allC[ch] = 'C'; allCDiameters[ch] = 5; } // 5cm = 2in
const r2 = computeVisitTotals(allC, allCDiameters);
assertClose(r2.totals.REASON, 6.0, 'REASON total (3 clockwise chakras at 2in)');
assertClose(r2.totals.EMOTION, 8.0, 'EMOTION total (4 clockwise chakras at 2in)');
assertClose(r2.totals.WILL, 10.0, 'WILL total (5 clockwise chakras at 2in)');
assertClose(r2.nei, 12.0, 'Maximum NEI (+12)');
assertEqual(r2.tndc, 0, 'TNDC (none distorted)');

console.log('\n== Test 3: all still (S) — worst case ==');
const allS = {};
for (const ch of ['7', '6A', '6B', '5A', '4A', '3A', '2A', '5B', '4B', '3B', '2B', '1']) allS[ch] = 'S';
const r3 = computeVisitTotals(allS);
assertClose(r3.nei, -24.0, 'NEI (12 chakras at -2)');
assertEqual(r3.tndc, 12, 'TNDC (all distorted)');

console.log('\n== Test 4: incomplete visit ==');
const partial = { '7': 'C' };
const r4 = computeVisitTotals(partial);
assertEqual(r4.complete, false, 'Incomplete visit detected');
assertEqual(r4.tndc, 0, 'TNDC does not count chakras not yet filled in');

console.log('\n== Test 5: major/minor modifier (sum of clockwise diameters, per domain) ==');
// Only clockwise notations (C, CER, CEL, CEV, CEH, CEAS) should count, and
// only their diameter (converted to inches) — counterclockwise, straight
// line and still notations must contribute 0 even with a diameter set.
const spins5 = {
  '7': 'C',    // REASON, clockwise, 3in -> counts
  '6A': 'CC',  // REASON, counterclockwise, 8in -> excluded
  '6B': 'S',   // REASON, still, 8in -> excluded
  '5A': 'CER', // EMOTION, clockwise, 5in -> counts
  '4A': 'CCEL',// EMOTION, counterclockwise, 8in -> excluded
  '3A': 'V',   // EMOTION, straight line, 8in -> excluded
  '2A': 'C',   // EMOTION, clockwise, 2in -> counts
  '5B': 'CEAS',// WILL, clockwise, 4in -> counts
  '4B': 'C',   // WILL, clockwise, 2in -> counts
  '3B': 'CC',  // WILL, counterclockwise, 8in -> excluded
  '2B': 'R',   // WILL, straight line, 8in -> excluded
  '1': 'C',    // WILL, clockwise, 3in -> counts
};
const diameters5 = {
  '7': 7.5, '6A': 20, '6B': 20,
  '5A': 12.5, '4A': 20, '3A': 20, '2A': 5,
  '5B': 10, '4B': 5, '3B': 20, '2B': 20, '1': 7.5,
};
const r5 = computeVisitTotals(spins5, diameters5);
assertClose(r5.totals.REASON, 3.0, 'REASON total (only the 3in clockwise chakra counts)');
assertClose(r5.totals.EMOTION, 7.0, 'EMOTION total (5in + 2in clockwise chakras)');
assertClose(r5.totals.WILL, 9.0, 'WILL total (4in + 2in + 3in clockwise chakras)');
assertEqual(r5.dominant.length, 1, 'Exactly one major modifier (no tie)');
assertEqual(r5.dominant[0], 'WILL', 'Major modifier (largest sum)');
assertEqual(r5.secondary[r5.secondary.length - 1], 'REASON', 'Minor modifier (smallest sum)');

console.log(`\n${failures === 0 ? 'ALL TESTS PASSED ✅' : failures + ' TEST(S) FAILED ❌'}`);
process.exit(failures === 0 ? 0 : 1);
