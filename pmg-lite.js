/* Локальна модель «опис своїми словами → запис довідника». Рахує у браузері: текст запиту нікуди не надсилається.
   Навчання й ваги - поза сайтом (робоча тека 20_кодування/model, README там); words/grams/fnv - дзеркало norm.py,
   збіг перевіряє parity.py. Модель лише пропонує коди, яких шукати; групи, пакети й суми рахує Кодер.
     const m = await PMG_LITE.load('../data/model/clin', 'v=20261225a');   // {vec, search}; ~15 МБ, вантажити за потреби
     m.search('водянка живота', 'dx', 8)  → [{code, kind, score}]
     m.describe(текст, 'dx', 8)           → те саме для опису випадку: цілим і за частинами між комами */
(function(g){
'use strict';
const enc=new TextEncoder();
const words=t=>t.toLowerCase().replace(/ґ/g,'г').replace(/['’ʼ`‘]/g,'').match(/[а-яіїєa-z]+|\d+/g)||[];
function grams(w){if(/^\d+$/.test(w)||w.length<3)return['<'+w+'>'];const b='<'+w+'>',r=['='+w];for(const n of[3,4,5])for(let i=0;i+n<=b.length;i++)r.push(b.slice(i,i+n));return r}
function fnv(s){let h=2166136261;for(const c of enc.encode(s)){h=Math.imul(h^c,16777619)>>>0}return h>>>0}
function create(meta,buf){
  const{B,D,N,mg}=meta,T=meta.texts||{};let o=0;const E=new Int8Array(buf,o,B*D);o+=B*D;const V=new Int8Array(buf,o,N*D);o+=N*D;o+=(4-o%4)%4;
  const es=new Float32Array(buf,o,B);o+=B*4;const W=new Float32Array(buf,o,B);o+=B*4;const vs=new Float32Array(buf,o,N);
  function vec(q){const r=new Float32Array(D);for(const w of words(q).slice(0,12)){const G=grams(w).slice(0,mg).map(x=>fnv(x)%(B-1)+1);let a=0;for(const i of G)a+=W[i];
      a=Math.log1p(Math.exp(a/G.length+.5))/Math.sqrt(G.length);for(const i of G){const k=es[i]*a;for(let d=0,p=i*D;d<D;d++,p++)r[d]+=E[p]*k}}
    let s=0;for(const x of r)s+=x*x;s=Math.sqrt(s)||1;for(let d=0;d<D;d++)r[d]/=s;return r}
  function search(q,kind,n){const r=vec(q),out=[];for(let i=0;i<N;i++){if(kind&&meta.kinds[i]!==kind)continue;let s=0;for(let d=0,p=i*D;d<D;d++,p++)s+=V[p]*r[d];out.push([s*vs[i],i])}
    out.sort((a,b)=>b[0]-a[0]);return out.slice(0,n||10).map(([s,i])=>({code:meta.codes[i],kind:meta.kinds[i],score:s,text:T[i]}))}
  function describe(q,kind,n){const P=q.split(/[,.;:\n]| і | та | й /).map(x=>x.trim()).filter(x=>words(x).length);const best=new Map();
    for(const x of P.length>1?[q,...P]:[q])for(const r of search(x,kind,n*6))if(!best.has(r.code)||best.get(r.code).score<r.score)best.set(r.code,r);
    return[...best.values()].sort((a,b)=>b.score-a.score).slice(0,n)}
  return{vec,search,describe}}
const wait={};
function load(base,v){const q=v?'?'+v:'';const part=(ext,how)=>fetch(base+ext+q).then(r=>{if(!r.ok)throw new Error(base+ext+' '+r.status);return r[how]()});
  if(!wait[base])wait[base]=Promise.all([part('.json','json'),part('.bin','arrayBuffer')]).then(([m,b])=>create(m,b)).catch(e=>{delete wait[base];throw e});
  return wait[base]}
const api={create,load,words,grams,fnv};if(typeof module!=='undefined')module.exports=api;else g.PMG_LITE=api;
})(typeof window!=='undefined'?window:globalThis);
