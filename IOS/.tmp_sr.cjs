const MASK64=(1n<<64n)-1n;
function toSigned(v){ // interpret as signed 64
  return v >= (1n<<63n) ? v - (1n<<64n) : v;
}
// Kotlin faithful: Long arithmetic, arithmetic shr, signed mod, abs
function kt(id, salt=0){
  let x = BigInt(id)*31n + BigInt(salt)*7919n;
  x = toSigned(x & MASK64);
  x = x ^ (x >> 13n);   // BigInt >> on negative BigInt is arithmetic (floor) -> matches Kotlin shr
  x = toSigned((x * 0x5deece66dn) & MASK64);
  x = x ^ (x >> 17n);
  const mod = toSigned((x % 10000n));
  const v = Number(mod < 0n ? -mod : mod)/10000;
  return Math.max(0, Math.min(v,1));
}
function ts(id, salt=0){
  let x = (BigInt(Math.trunc(id))*31n + BigInt(Math.trunc(salt))*7919n) & MASK64;
  x = x ^ (x >> 13n);
  x = (x * 0x5deece66dn) & MASK64;
  x = x ^ (x >> 17n);
  const mod = x % 10000n;
  const v = Number(mod < 0n ? -mod : mod)/10000;
  return Math.max(0, Math.min(v,1));
}
const ids=[1,2,3,42,123,999,1234,7919,1234567890,9876543210,-1,-42,0];
for(const id of ids){const a=kt(id),b=ts(id);console.log(String(id).padStart(12), a.toFixed(4), b.toFixed(4), a===b?'SAME':'**DIVERGE**');}
console.log('--- salt variants ---');
for(const [id,s] of [[1234567890,7],[5,3],[100,0]]){const a=kt(id,s),b=ts(id,s);console.log(id,s,a.toFixed(4),b.toFixed(4),a===b?'SAME':'**DIVERGE**');}
