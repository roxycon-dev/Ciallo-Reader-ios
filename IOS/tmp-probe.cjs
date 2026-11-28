const { createHash } = require('node:crypto');
const MASK64 = (1n<<64n)-1n;
function splitmix64Bytes(seed, count){
  let state = BigInt(seed) & MASK64;
  const bytes = new Uint8Array(count);
  for (let i=0;i<count;i++){
    state = (state + 0x9E3779B97F4A7C15n) & MASK64;
    let z = state;
    z = ((z ^ (z>>30n)) * 0xBF58476D1CE4E5B9n) & MASK64;
    z = ((z ^ (z>>27n)) * 0x94D049BB133111EBn) & MASK64;
    z ^= z >> 31n;
    bytes[i] = Number((z>>56n)&0xffn);
  }
  return bytes;
}
const W=48,H=48,TILE=48,HALO=16,SIDE=80;
const rgb = splitmix64Bytes(1592590577, W*H*3);
console.log('page sha256', createHash('sha256').update(Buffer.from(rgb)).digest('hex'));
// argb
const argb = new Uint32Array(W*H);
for (let i=0;i<argb.length;i++){ const at=i*3; argb[i] = (0xff000000 | (rgb[at]<<16) | (rgb[at+1]<<8) | rgb[at+2])>>>0; }
// readMangaJaNaiTile at (0,0)
const target = new Uint32Array(SIDE*SIDE);
const left=0, top=0, right=Math.min(W, 0+TILE+HALO), bottom=Math.min(H, 0+TILE+HALO);
const dx = left-0+HALO, dy = top-0+HALO, width=right-left, height=bottom-top;
for (let row=0; row<height; row++) for (let col=0; col<width; col++) target[(dy+row)*SIDE + dx+col] = argb[(top+row)*W + left+col];
for (let row=dy; row<dy+height; row++){
  const off = row*SIDE;
  target.fill(target[off+dx], off, off+dx);
  target.fill(target[off+dx+width-1], off+dx+width, off+SIDE);
}
for (let row=0; row<dy; row++) target.copyWithin(row*SIDE, dy*SIDE, (dy+1)*SIDE);
for (let row=dy+height; row<SIDE; row++) target.copyWithin(row*SIDE, (dy+height-1)*SIDE, (dy+height)*SIDE);
// pack NCHW float32
const floats = new Float32Array(3*SIDE*SIDE);
for (let c=0;c<3;c++) for (let i=0;i<SIDE*SIDE;i++){
  const p = target[i];
  floats[c*SIDE*SIDE + i] = (((p >>> ((2-c)*8)) & 0xff) / 255);
}
const buf = Buffer.alloc(3*SIDE*SIDE*4);
for (let i=0;i<floats.length;i++) buf.writeFloatLE(floats[i], i*4);
console.log('tile input sha256', createHash('sha256').update(buf).digest('hex'), 'bytes', buf.length);
