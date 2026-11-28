import { readFileSync } from 'node:fs';
const f = 'src/core/wenku/flight.ts';
const s = readFileSync(f, 'utf8');
for (const name of ['volumeFlightBegin','volumeFlightReverse','volumeFlightPublish','volumeFlightFinished','volumeFlightCancel','volumeFlightIdle','volumeFlightDurationMs','volumeFlightShouldArrive','volumeFlightPose','volumeFlightVisible','VolumeFlightBeginInput']) {
  const idx = s.indexOf('export function ' + name);
  const idx2 = s.indexOf('export interface ' + name);
  const at = idx !== -1 ? idx : idx2;
  if (at === -1) { console.log('MISSING ' + name); continue; }
  console.log('--- ' + name + ' ---');
  console.log(s.slice(at, s.indexOf('\n}', at) + 2));
}
