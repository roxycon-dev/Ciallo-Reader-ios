const WAVE_LAYERS=4,BASE=0.010,FREQ_RAMP=0.18,AMPL=0.08,PH_RAMP=0.35,PH_SPEED=2.2,RATIO=2.7,SAMP=0.35;
function waveY(x,base,freq,amp,ph){
  return base + Math.sin(x*freq+ph)*amp + Math.sin(x*freq*RATIO + ph*1.7)*amp*SAMP;
}
const h=100,w=60,time=0;
const baseline0=h*0.97;
for (const layer of [3,2,1,0]) {
  const layerT=layer/(WAVE_LAYERS-1);
  const freq=BASE*(1+layer*FREQ_RAMP);
  const ampl=h*0.018*Math.max(1-layer*AMPL,0.05);
  const phase=time*PH_SPEED*(1+layer*PH_RAMP)+layer*(Math.PI/WAVE_LAYERS);
  const y0=waveY(0,baseline0-layer*h*0.012,freq,ampl,phase);
  const y6=waveY(6,baseline0-layer*h*0.012,freq,ampl,phase);
  const alpha=0.12+0.22*(1-layerT);
  console.log('layer',layer,'y0',y0.toFixed(4),'y6',y6.toFixed(4),'alphaByte',Math.round(Math.max(0,Math.min(1,alpha))*255)&0xff);
}
