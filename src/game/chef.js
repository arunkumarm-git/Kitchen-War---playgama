// Top-down chef facing right. makeChef(playerId) always returns the same look for the same id.
// Converted to ES module export from assets/chef.js with zero visual changes.
const O='#3a2430';
const c=(x,y,r,f,s='')=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" ${s}/>`;
const p=(d,f,s='')=>`<path d="${d}" fill="${f}" ${s}/>`;
const line=(d,col,w)=>p(d,'none',`stroke="${col}" stroke-width="${w}"`);
// hats sit toward the back of the head so the face stays visible
const CUISINES={
 french:{coat:'#f4f4f8',hat:()=>[[74,100],[108,94],[124,128],[108,162],[74,156],[62,128]].map(a=>c(a[0],a[1],27,'#fff')).join('')+c(96,128,30,'#fff','stroke="none"')+c(96,128,9,'#3454a5')},
 japanese:{coat:'#2f4a7c',hat:()=>c(116,128,50,'#2b2028')+line('M132 80 Q152 128 132 176','#fff',20)+c(142,128,8,'#e53935','stroke="none"')+line('M76 122 L40 104 M76 134 L40 152','#fff',11)},
 italian:{coat:'#2e8b57',hat:()=>c(106,128,52,'#d63c35')+c(106,128,34,'#fff')+c(106,128,17,'#2e8b57')},
 indian:{coat:'#f28c28',hat:()=>c(108,128,52,'#ffb02e')+[0,60,120,180,240,300].map(a=>c(108+32*Math.cos(a*Math.PI/180),128+32*Math.sin(a*Math.PI/180),7,'#b3246b','stroke="none"')).join('')+c(108,128,13,'#b3246b')},
 mexican:{coat:'#c2387a',hat:()=>c(108,128,66,'#e8b95b')+c(108,128,48,'none','stroke="#1f9e89" stroke-width="10"')+c(108,128,28,'#d39a3c')},
 chinese:{coat:'#c62828',hat:()=>p('M84 80 H132 L166 108 V148 L132 176 H84 L50 148 V108 Z','#232a36')+line('M84 80 L132 176 M132 80 L84 176 M50 128 H166','#ffca28',5)+c(108,128,17,'#e53935')}
};
const SKIN=['#ffd9b3','#f0b98a','#c68a5e','#8d5a3b'];
const APRON=['#ffffff','#ffe066','#7ad3f0','#b6e36b','#d3a6ff'];
function hash(s){let h=2166136261;for(const ch of String(s))h=Math.imul(h^ch.charCodeAt(0),16777619);return h>>>0;}
function makeChef(id,cuisine){
 let h=hash(id); const pick=a=>{const v=a[h%a.length];h=hash(h+'x');return v;};
 const name=cuisine||pick(Object.keys(CUISINES)), k=CUISINES[name], skin=pick(SKIN), apron=pick(APRON);
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><g stroke="${O}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"><ellipse cx="128" cy="136" rx="72" ry="90" fill="#000" opacity=".18" stroke="none"/><ellipse cx="116" cy="128" rx="60" ry="86" fill="${k.coat}"/>${line('M136 54 Q184 128 136 202',apron,16)}${c(154,48,20,skin)}${c(154,208,20,skin)}${c(130,128,58,skin)}${k.hat()}${c(172,110,6,O)}${c(172,146,6,O)}${line('M181 116 Q190 128 181 140',O,5)}</g></svg>`;
 return {cuisine:name,svg,url:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)};
}
export { makeChef, CUISINES };
