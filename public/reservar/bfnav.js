/* BarberFlowBR · navegación visual (barra inferior, menú "Más", próximo turno). No toca la lógica de reservas. */
(()=>{
const I={
 home:'<svg viewBox="0 0 24 24" stroke-linejoin="round" stroke-linecap="round"><path d="M3.5 11.2 12 4l8.5 7.2V20a1 1 0 0 1-1 1H14.5v-6h-5v6H4.5a1 1 0 0 1-1-1z"/></svg>',
 cut:'<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6.5" r="3"/><circle cx="6" cy="17.5" r="3"/><path d="M8.4 8.4 20 19M8.4 15.6 20 5"/></svg>',
 barber:'<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c.6-4.2 3.6-6.5 8-6.5s7.4 2.3 8 6.5"/><path d="M10.2 15 12 18l1.8-3"/></svg>',
 cal:'<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01M16 17.5h.01" stroke-width="2.6"/></svg>',
 more:'<svg viewBox="0 0 24 24" stroke-linecap="round"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.4"/></svg>'};
const $=s=>document.querySelector(s);
/* Barra inferior */
const nav=document.createElement('nav');nav.className='bfnav';nav.setAttribute('aria-label','Navegación');
nav.innerHTML=[['top','Inicio',I.home],['svc','Servicios',I.cut],['stf','Barberos',I.barber],['mis','Turnos',I.cal],['more','Más',I.more]]
 .map(([k,t,i],n)=>`<button type="button" data-go="${k}"${n?'':' class="on"'}>${i}<span>${t}</span></button>`).join('');
document.body.appendChild(nav);
const go=k=>{
 if(k==='top')scrollTo({top:0,behavior:'smooth'});
 else if(k==='svc'||k==='stf'){const e=document.getElementById(k==='svc'?'secSvc':'secStf');if(e)e.scrollIntoView({behavior:'smooth',block:'start'})}
 else if(k==='mis')location.href='/reservar/mis-turnos.html';
 else openMore()};
nav.addEventListener('click',e=>{const b=e.target.closest('button');if(b)go(b.dataset.go)});
const mb=document.getElementById('bfMenu');if(mb)mb.addEventListener('click',openMore);
function mark(){const h=innerHeight,top=id=>{const e=document.getElementById(id);return e?e.getBoundingClientRect().top:1e9};
 let k='top';if(scrollY>160)k='svc';if(top('secStf')<h*.55)k='stf';
 nav.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.go===k))}
addEventListener('scroll',mark,{passive:true});
/* Menú "Más" */
function openMore(){
 if($('.bfmore'))return;
 const links=[...document.querySelectorAll('.hero .contact a')].map(a=>{const c=a.cloneNode(true);c.className='bfrow';return c.outerHTML}).join('');
 const lc=document.getElementById('lc'),card=lc&&!lc.hidden?'<a class="bfrow" href="/tarjeta/">Mi tarjeta de puntos</a>':'';
 const d=document.createElement('div');d.className='bfmore';
 d.innerHTML=`<div class="bfsheet" role="dialog" aria-label="Más"><h3>Más</h3>${links}<a class="bfrow" href="/reservar/mis-turnos.html">Mis turnos / cancelar</a>${card}<button type="button" class="bfrow" data-theme-btn>Cambiar modo claro / oscuro</button><button type="button" class="bfclose">Cerrar</button></div>`;
 document.body.appendChild(d);requestAnimationFrame(()=>d.classList.add('in'));
 const close=()=>{d.classList.remove('in');setTimeout(()=>d.remove(),250)};
 d.addEventListener('click',e=>{if(e.target===d||e.target.closest('.bfclose'))close();const t=e.target.closest('[data-theme-btn]');if(t&&window.toggleTheme)toggleTheme()});
 addEventListener('keydown',function f(e){if(e.key==='Escape'){close();removeEventListener('keydown',f)}})}
/* Próximo turno disponible (usa la misma API de horarios que la reserva) */
let cache='',busy=false;
const pad=n=>String(n).padStart(2,'0');
const addDays=(d,n)=>{const x=new Date(d+'T12:00:00');x.setDate(x.getDate()+n);return x.getFullYear()+'-'+pad(x.getMonth()+1)+'-'+pad(x.getDate())};
const put=()=>{const e=document.getElementById('nextSlot');if(e&&cache)e.textContent=cache};
async function load(){
 if(busy||cache)return;let d;try{d=data}catch(e){return}
 if(!d||!d.services||!d.staff||!window.api)return;busy=true;
 try{
  const sv=d.services.slice().sort((a,b)=>(a.duration||0)-(b.duration||0))[0];
  if(!sv||!d.staff.length)throw 0;
  for(let i=0;i<Math.min(3,d.days||3);i++){
   const date=addDays(d.today,i);
   const r=await Promise.all(d.staff.map(s=>api(`/availability?date=${date}&service=${sv.id}&staff=${s.id}&guest=0&extras=`).then(x=>(x.times||[]).map(t=>typeof t==='string'?t:(t.time||t.t||''))).catch(()=>[])));
   const all=r.flat().filter(Boolean).sort();
   if(all.length){const w=i===0?'Hoy':i===1?'Mañana':(x=>x.charAt(0).toUpperCase()+x.slice(1))(new Date(date+'T12:00:00').toLocaleDateString('es-AR',{weekday:'long'}));cache=w+' • '+all[0]+' hs';return}
  }
  cache='Consultá horarios';
 }catch(e){cache='Consultá horarios'}finally{busy=false;put()}}
new MutationObserver(()=>{put();load()}).observe(document.getElementById('app'),{childList:true});
let tries=0;const tm=setInterval(()=>{put();load();if(cache||++tries>40)clearInterval(tm)},500);
})();
