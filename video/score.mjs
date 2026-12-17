// Original 100 bpm instrumental, "Afterlight". No samples, all sounds synthesized here at 48 kHz. Writes the Git-ignored stems to video/assets/private/.
import {execFileSync} from 'node:child_process'
const sr=48000, beat=.6, tau=Math.PI*2
const hz=n=>440*2**((n-69)/12)
let seed=342
const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648-1)
const requested=process.argv.slice(2).map(Number)
for (const length of requested.length ? requested : [48,15,30]) {
  const samples=sr*length, beats=length/beat, c=[new Float32Array(samples),new Float32Array(samples)]
  const draw=(at,dur,pan,amp,fn)=>{
    const start=Math.round(at*beat*sr), stop=Math.min(samples,start+Math.floor(dur*sr))
    const l=amp*Math.sqrt(1-pan),r=amp*Math.sqrt(1+pan)
    for(let i=start;i<stop;i++){
      const x=fn((i-start)/sr)*Math.min(1,(stop-i)/960)
      c[0][i]+=x*l; c[1][i]+=x*r
    }
  }
  const harmony=[
    [38,57,61,64,66,69], [33,56,59,61,64,68], [37,56,59,61,64,68], [30,54,57,61,64,66],
    [38,54,57,61,64,69], [40,56,59,62,66,71], [33,52,56,59,61,64], [37,52,56,59,61,68]
  ]
  const accent=length===48?[0,4,8,12,18,22,26,33,38,43,48,52,56,61,68,74]:length===75?[0,6,17,25,50,67,75,87,104,110,115]:length===30?[0,4,12,20,27,37,44]:[0,3,10,17,22]
  const bell=(at,n,amp,pan)=>{
    let w=tau*hz(n)
    draw(at,1.9,pan,amp,t=>Math.min(1,t/.008)*Math.exp(-4.3*t)*(.83*Math.sin(w*t+1.07*Math.exp(-14*t)*Math.sin(2*w*t))+.17*Math.sin(w*2.004*t)))
  }
  for(let j=0;j<beats-4;j+=4){
    const [bass,...notes]=harmony[(j/4)%harmony.length]
    for(let i=0;i<4;i++){
      const w=tau*hz(notes[i])
      draw(j,3.21,[-.49,.26,.44,-.24][i],.071,t=>(1-Math.exp(-t*5))*Math.min(1,(3.21-t)*1.28)*(.63*Math.sin(w*t)+.37*Math.sin(w*1.003*t+.45)+.08*Math.sin(w*2*t)))
    }
    for(const offset of [0,2.5]){
      const w=tau*hz(bass)
      draw(j+offset,offset===0?1.4:.76,0,.16,t=>(1-Math.exp(-t*25))*Math.exp(-t*1.5)*(Math.sin(w*t)+.22*Math.sin(2*w*t)+.08*Math.sin(3*w*t)))
    }
    const motif=[[2,4,3,1],[3,2,0,1],[0,1,3,2],[1,0,2,3]][(j/4)%4]
    for(const [k,d] of [0,.75,1.5,3].entries()){
      if(j+d>=beats-4 || (j>20&&j<48&&k===1) || (j>65&&j<75&&k%2))continue
      bell(j+d,notes[motif[k]]+(k===1?12:0),k===0?.09:.056,(k-1.5)*.22)
    }
  }
  for(let j=0;j<beats-4;j++){
    const sparse=length===48?(j>=8&&j<12||j>=38&&j<43||j>=68&&j<72):length===75&&(j<16||j>=67&&j<75||j>=104&&j<115)
    if(!sparse||j%4===0)draw(j,.41,0,.24,t=>Math.min(1,t*600)*Math.sin(tau*(49*t+2.9*(1-Math.exp(-t*39))))*Math.exp(-11*t))
    if(sparse)continue
    if(j%2){
      let lp=0
      draw(j,.23,.07,.055,t=>Math.min(1,t*1500)*Math.exp(-23*t)*(.8*(lp=.55*lp+.45*noise())+.45*Math.sin(196*tau*t)))
    }
    let prev=0
    draw(j+.505,.112,j%2?-.27:.27,.020,t=>{let a=noise();let v=a-prev;prev=a;return v*Math.exp(-49*t)})
  }
  for(const j of accent) if(j<beats-4)bell(j,harmony[Math.floor(j/4)%8][3]+12,.066,-.13)
  for (const [k,n] of [33,52,57,61,64,71,76].entries()){
    const w=tau*hz(n)
    draw(beats-4+k*.055,2.4,(k-3)*.12,.084,t=>(1-Math.exp(-t*32))*Math.exp(-t*1.54)*Math.sin(w*t))
  }
  const out=new Float32Array(samples*2)
  for(let i=0;i<samples;i++){
    const delay=i-21600
    if(delay>0){c[0][i]+=.17*c[1][delay];c[1][i]+=.17*c[0][delay]}
    for(let k=0;k<2;k++)out[i*2+k]=Math.tanh(c[k][i]*1.2)*Math.min(1,(samples-i)/18000)
  }
  const stem='video/assets/private/music-'+length
  execFileSync('ffmpeg',['-v','error','-y','-f','f32le','-ar','48000','-ac','2','-i','pipe:0','-c:a','pcm_s24le',stem+'.wav'], {input:Buffer.from(out.buffer)})
  console.log(length,'seconds')
}
