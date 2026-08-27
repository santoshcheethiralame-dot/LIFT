/** Which Razorpay decline reasons this project can read, and which it refuses. */
import { mapDeclineReason, mappedReasons, refusedReasons } from '../lib/razorpay.js';

console.log("Razorpay's decline reasons, as this project reads them\n");
console.log('  reason                          becomes                  why');
for (const reason of mappedReasons()) {
  const m = mapDeclineReason(reason);
  if (!m.known) continue;
  console.log('  ' + reason.padEnd(32) + m.code.padEnd(25) + m.note);
}
console.log('\nrefused, and the ground for refusing');
for (const { reason, note } of refusedReasons()) {
  console.log('  ' + reason.padEnd(36) + note);
}
console.log('\nAnything not listed becomes an exception carrying the raw string.');
console.log('A confident wrong answer here would enter a calibrated posterior');
console.log('and corrupt it without anything looking wrong.');
