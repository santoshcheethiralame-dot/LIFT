import { allRules } from '../lib/gates.js';
console.log('gates enforced, and where each comes from\n');
for (const r of allRules()) {
  console.log(r.id.padEnd(20) + r.says);
  console.log(''.padEnd(20) + '  ' + r.source);
}
