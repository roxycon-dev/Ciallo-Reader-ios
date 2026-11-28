const MASK64=(1n<<64n)-1n;
const sgn=(v)=> v >= (1n<<63n) ? v - (1n<<64n) : v;
function kt(id,salt=0){let x=sgn((BigInt(id)*31n+BigInt(salt)*7919n)&MASK64);x=x^(x>>13n);x=sgn((x*0x5deece66dn)&MASK64);x=x^(x>>17n);const m=sgn(x%10000n);return Math.max(0,Math.min(Number(m<0n?-m:m)/10000,1));}
function ts(id,salt=0){let x=(BigInt(Math.trunc(id))*31n+BigInt(Math.trunc(salt))*7919n)&MASK64;x=x^(x>>13n);x=(x*0x5deece66dn)&MASK64;x=x^(x>>17n);const m=x%10000n;return Math.max(0,Math.min(Number(m<0n?-m:m)/10000,1));}
const ids=[-1,-2,-3,-42,-100,-999,-1234567890,9876543210,10000000000];
for(const id of ids){const a=kt(id),b=ts(id);console.log(String(id).padStart(14), 'kotlin', a.toFixed(4), 'ts', b.toFixed(4), a===b?'SAME':'**DIVERGE**');}
