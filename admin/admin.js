const $=id=>document.getElementById(id);let api=localStorage.getItem("universum-admin-api")||"",session=sessionStorage.getItem("universum-admin-session")||"",tracks=[],overrides={},covers={},selected=null,me=null,pending={overrides:{},covers:{}};const selectedIds=new Set();let visibleLimit=250;
$("apiBase").value=api;
function base(){return api.replace(/\/$/,"")}
function notice(msg,type=""){const n=$("notice");n.textContent=msg;n.className="notice "+type}
function headers(){return {"Content-Type":"application/json",...(session?{"Authorization":"Bearer "+session}:{})}}
async function request(path,options={}){const r=await fetch(base()+path,{...options,credentials:"omit",headers:{...headers(),...(options.headers||{})}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||("HTTP "+r.status));return d}
function effective(t){const o=overrides[t.id]||{};return {title:o.title??t.title,artist:o.artist??t.artist}}
function renderList(){if(!Array.isArray(tracks)){notice("Каталог не загружен: API вернул не массив треков. Переподключись к Worker после обновления.","error");return}const q=$("search").value.toLowerCase().trim();const matching=tracks.filter(t=>{const x=effective(t);return (x.title+" "+x.artist).toLowerCase().includes(q)});const found=matching.slice(0,visibleLimit);$("moreInfo").textContent="Показано "+found.length+" из "+matching.length;$("moreBtn").hidden=found.length>=matching.length;$("list").innerHTML=found.map(t=>{const x=effective(t);const legacyId=t.id.replace(/%2F/i,"/");const cover=covers[t.id]||covers[legacyId];return '<div class="item '+(selected?.id===t.id?'active':'')+'" data-id="'+encodeURIComponent(t.id)+'"><input class="pick" type="checkbox" aria-label="Выбрать композицию" '+(selectedIds.has(t.id)?'checked':'')+'><img class="thumb" src="'+(cover||"")+'" onerror="this.style.visibility=\'hidden\'"><div class="item-info"><b>'+esc(x.title)+'</b><small>'+esc(x.artist||"Неизвестный автор")+'</small></div></div>'}).join("")||'<div class="empty">Ничего не найдено</div>';document.querySelectorAll(".item").forEach(el=>{el.onclick=e=>{if(e.target.classList.contains("pick"))return;selectTrack(decodeURIComponent(el.dataset.id))};const cb=el.querySelector(".pick");cb.onchange=()=>{const id=decodeURIComponent(el.dataset.id);if(cb.checked)selectedIds.add(id);else selectedIds.delete(id);updateBulkCount()}});$("count").textContent=tracks.length+" треков";updateBulkCount()}
function updateBulkCount(){$("bulkCount").textContent=selectedIds.size+" выбрано";$("bulkPanel").classList.toggle("hidden",selectedIds.size===0);if($("batchFindCovers"))$("batchFindCovers").disabled=selectedIds.size===0}
function draftKey(){return "universum-admin-draft:"+base()}
function updatePublishUI(){const count=Object.keys(pending.overrides).length+Object.keys(pending.covers).length;$("pendingInfo").textContent=count?("Ожидают публикации: "+count+" изменений"):"Нет неопубликованных изменений";$("publish").disabled=!count;$("discardPending").disabled=!count}
function persistDraft(){localStorage.setItem(draftKey(),JSON.stringify(pending));updatePublishUI()}
function stageChanges(changes,message){for(const kind of ["overrides","covers"]){const patch=changes[kind]||{};for(const [id,value] of Object.entries(patch)){pending[kind][id]=value;if(value===null)delete (kind==="overrides"?overrides:covers)[id];else (kind==="overrides"?overrides:covers)[id]=value;}}persistDraft();renderList();if(selected)selectTrack(selected.id);notice(message+" Изменения пока не опубликованы.","good")}
function restoreDraft(){try{const saved=JSON.parse(localStorage.getItem(draftKey())||"null");if(saved&&saved.overrides&&saved.covers){pending=saved;for(const kind of ["overrides","covers"])for(const [id,value] of Object.entries(pending[kind])){if(value===null)delete (kind==="overrides"?overrides:covers)[id];else (kind==="overrides"?overrides:covers)[id]=value;}}}catch{pending={overrides:{},covers:{}}}updatePublishUI()}
$("publish").onclick=async()=>{const count=Object.keys(pending.overrides).length+Object.keys(pending.covers).length;if(!count)return;$("publish").disabled=true;notice("Публикуем "+count+" изменений одним пакетом…");try{const result=await request("/api/save",{method:"POST",body:JSON.stringify({changes:pending})});if(!result||!result.covers||!result.overrides)throw new Error("GitHub не подтвердил полный состав опубликованных изменений.");overrides=result.overrides;covers=result.covers;pending={overrides:{},covers:{}};localStorage.removeItem(draftKey());updatePublishUI();renderList();if(selected)selectTrack(selected.id);notice("Опубликовано в GitHub одним пакетом. Изменений: "+count+".","good")}catch(e){$("publish").disabled=false;notice("Публикация не удалась; черновик сохранён: "+e.message,"error")}};
$("discardPending").onclick=()=>{if(!confirm("Отменить все неопубликованные изменения?"))return;pending={overrides:{},covers:{}};localStorage.removeItem(draftKey());load()};
function saveBulk(mutator,message){if(!selectedIds.size)return;const changes={overrides:{},covers:{}};for(const id of selectedIds){const next={...overrides},nextCovers={...covers};mutator(id,next,nextCovers);if(Object.prototype.hasOwnProperty.call(next,id))changes.overrides[id]=next[id];else if(Object.prototype.hasOwnProperty.call(overrides,id))changes.overrides[id]=null;const legacy=id.replace(/%2F/i,"/"),oldCover=covers[id]??covers[legacy],newCover=nextCovers[id]??nextCovers[legacy];if(newCover!==oldCover)changes.covers[id]=newCover??null;}stageChanges(changes,message+" ("+selectedIds.size+" треков).");}
$("selectVisible").onclick=()=>{const q=$("search").value.toLowerCase().trim();tracks.filter(t=>{const x=effective(t);return (x.title+" "+x.artist).toLowerCase().includes(q)}).slice(0,visibleLimit).forEach(t=>selectedIds.add(t.id));renderList()};
$("clearSelection").onclick=()=>{selectedIds.clear();renderList()};
$("bulkArtistApply").onclick=()=>{const artist=$("bulkArtist").value.trim();if(!artist){notice("Введи исполнителя для массового изменения.","error");return}saveBulk((id,next)=>{const t=tracks.find(x=>x.id===id),x=effective(t);next[id]={...x,artist}}, "Исполнитель обновлён")};
$("bulkCoverApply").onclick=()=>{const cover=$("bulkCover").value.trim();if(!/^https?:\/\//i.test(cover)){notice("Укажи корректную ссылку http(s) на обложку.","error");return}saveBulk((id,next,nextCovers)=>{nextCovers[id]=cover},"Обложка назначена")};
$("bulkCoverRemove").onclick=()=>saveBulk((id,next,nextCovers)=>{delete nextCovers[id];delete nextCovers[id.replace(/%2F/i,"/")]},"Обложки удалены");
$("bulkReset").onclick=()=>{if(!confirm("Сбросить индивидуальные названия и авторов выбранных композиций?"))return;saveBulk((id,next)=>{delete next[id]},"Индивидуальные данные сброшены")};

let batchStopRequested=false,batchResults=[];
function renderBatchResults(){
 const root=$("batchResults");if(!root)return;
 root.innerHTML=batchResults.map((entry,index)=>{
  const head='<section class="batch-result"><div class="batch-track"><b>'+esc(entry.track.title)+'</b><small>'+esc(entry.track.artist||"Неизвестный автор")+'</small><span class="hint">'+esc(entry.status)+'</span></div>';
  if(!entry.candidates.length)return head+'<p class="hint">Подходящие обложки не найдены.</p></section>';
  const choices=entry.candidates.slice(0,3).map((item,ci)=>'<div class="batch-choice"><img src="'+esc(item.url)+'" alt="" onerror="this.style.opacity=.2"><div class="candidate-info"><b>'+esc(item.album||item.title)+'</b><small>'+esc(item.artist||item.title)+' · '+esc(item.source)+' · '+Math.round(item.score*100)+'%</small><button class="btn" data-batch-track="'+index+'" data-batch-candidate="'+ci+'">В черновик</button></div></div>').join("");
  return head+'<div class="batch-choices">'+choices+'</div></section>';
 }).join("");
 root.querySelectorAll("[data-batch-track]").forEach(button=>button.onclick=()=>{
  const entry=batchResults[Number(button.dataset.batchTrack)],item=entry?.candidates[Number(button.dataset.batchCandidate)];
  if(!entry||!item)return;
  const changes={overrides:{},covers:{}};changes.covers[entry.track.id]=item.url;
  stageChanges(changes,"Обложка добавлена в черновик: "+entry.track.title);
  entry.status="Обложка добавлена в черновик";renderBatchResults();
 });
}
$("batchFindCovers").onclick=async()=>{
 const ids=[...selectedIds].slice(0,20);
 if(!ids.length)return;
 const queue=ids.map(id=>tracks.find(t=>t.id===id)).filter(t=>t&&!covers[t.id]&&!covers[t.id.replace(/%2F/i,"/")]);
 if(!queue.length){notice("Среди выбранных треков нет композиций без назначенной обложки.");return}
 batchStopRequested=false;batchResults=queue.map(track=>({track:{...track,...effective(track)},candidates:[],status:"Ожидает поиска"}));
 renderBatchResults();$("batchFindCovers").disabled=true;$("batchStopCovers").hidden=false;
 for(let i=0;i<batchResults.length;i++){
  if(batchStopRequested){batchResults[i].status="Остановлено";for(let j=i+1;j<batchResults.length;j++)batchResults[j].status="Не обработан";break}
  const entry=batchResults[i];entry.status="Ищем…";renderBatchResults();notice("Поиск обложек: "+(i+1)+" из "+batchResults.length+" — "+entry.track.title+". Не закрывай страницу.");
  try{const result=await findCoverCandidates(entry.track);entry.candidates=result.candidates;entry.status=result.candidates.length?"Найдено вариантов: "+result.candidates.length:"Ничего не найдено";if(result.errors.length)entry.status+=" · "+result.errors.join("; ")}
  catch(error){entry.status="Ошибка поиска: "+error.message}
  renderBatchResults();
 }
 $("batchFindCovers").disabled=selectedIds.size===0;$("batchStopCovers").hidden=true;$("batchStopCovers").disabled=false;
 const found=batchResults.filter(x=>x.candidates.length).length;
 notice("Пакетный поиск завершён: "+found+" из "+batchResults.length+" треков имеют варианты. Выбирай обложки вручную — они сохраняются в черновики.","good");
};
$("batchStopCovers").onclick=()=>{batchStopRequested=true;$("batchStopCovers").disabled=true;notice("Останавливаем пакет после текущего трека…")};


function coverNorm(value){return String(value||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9а-яё]+/gi," ").trim().replace(/\s+/g," ")}
function coverScore(a,b){const x=coverNorm(a),y=coverNorm(b);if(!x||!y)return 0;if(x===y)return 1;if(x.includes(y)||y.includes(x)){const ratio=Math.min(x.length,y.length)/Math.max(x.length,y.length);if(ratio>=.62)return .88}const aa=new Set(x.split(" ")),bb=new Set(y.split(" "));const common=[...aa].filter(v=>bb.has(v)).length;return common/(new Set([...aa,...bb]).size||1)}
let itunesJsonpId=0;
function itunesSearch(term){return new Promise((resolve,reject)=>{const callback="universumAdminItunes"+(++itunesJsonpId),script=document.createElement("script");let timer;const done=(err,data)=>{clearTimeout(timer);delete window[callback];script.remove();err?reject(err):resolve(data)};timer=setTimeout(()=>done(new Error("iTunes timeout")),12000);window[callback]=data=>done(null,data);script.onerror=()=>done(new Error("iTunes request failed"));script.src="https://itunes.apple.com/search?term="+encodeURIComponent(term)+"&entity=song&limit=25&callback="+callback;document.head.appendChild(script)})}
let adminMbQueue=Promise.resolve(),adminMbLast=0;
function adminMusicBrainzFetch(url){const job=adminMbQueue.then(async()=>{const wait=Math.max(0,1100-(Date.now()-adminMbLast));if(wait)await new Promise(resolve=>setTimeout(resolve,wait));adminMbLast=Date.now();return fetch(url,{headers:{"Accept":"application/json"}})});adminMbQueue=job.catch(()=>undefined);return job}
async function musicBrainzCandidates(track){
 const q=encodeURIComponent('recording:"'+String(track.title||"").replace(/(["\\])/g,"\\$1")+'"');
 const response=await adminMusicBrainzFetch("https://musicbrainz.org/ws/2/recording/?query="+q+"&fmt=json&limit=10");
 if(!response.ok)throw new Error("MusicBrainz HTTP "+response.status);
 const recordings=(await response.json()).recordings||[];
 const ranked=recordings.map(recording=>{const artist=(recording["artist-credit"]||[]).map(p=>typeof p==="string"?p:(p.name||p.artist?.name||"")).join(" ");const titleScore=coverScore(track.title,recording.title),artistScore=track.artist?coverScore(track.artist,artist):0;return {recording,artist,titleScore,score:track.artist?titleScore*.8+artistScore*.2:titleScore}}).filter(x=>x.titleScore>=.88&&x.score>=.68).sort((a,b)=>b.score-a.score);
 const out=[];
 for(const item of ranked.slice(0,3)){
  const detailResponse=await adminMusicBrainzFetch("https://musicbrainz.org/ws/2/recording/"+item.recording.id+"?inc=releases+release-groups+artist-credits&fmt=json");
  if(!detailResponse.ok)continue;
  const detail=await detailResponse.json(),groups=detail["release-groups"]||[];
  if(!groups.length)for(const release of detail.releases||[]){const group=release["release-group"];if(group?.id&&!groups.some(x=>x.id===group.id))groups.push(group)}
  groups.sort((a,b)=>({Album:0,Single:1,EP:2}[a["primary-type"]]??3)-({Album:0,Single:1,EP:2}[b["primary-type"]]??3));
  for(const group of groups.slice(0,4)){
   try{const artResponse=await fetch("https://coverartarchive.org/release-group/"+group.id,{headers:{"Accept":"application/json"}});if(!artResponse.ok)continue;const art=await artResponse.json(),front=(art.images||[]).find(x=>x.front)||(art.images||[])[0],url=front?.thumbnails?.["500"]||front?.thumbnails?.large||front?.image;if(url)out.push({source:"MusicBrainz · Cover Art Archive",title:detail.title||track.title,artist:item.artist||track.artist,album:group.title||"Релиз без названия",url,score:item.score})}catch{}
  }
 }
 return out;
}
async function findCoverCandidates(track){
 const candidates=[],errors=[];
 const term=(track.title+" "+(track.artist||"")).trim();
 const jobs=[
  (async()=>{try{const data=await itunesSearch(term);for(const item of data.results||[]){const ts=coverScore(track.title,item.trackName),as=track.artist?coverScore(track.artist,item.artistName):0,score=track.artist?ts*.78+as*.22:ts;if(ts>=.65&&score>=.62&&item.artworkUrl100)candidates.push({source:"Apple iTunes",title:item.trackName,artist:item.artistName,album:item.collectionName||"",url:item.artworkUrl100.replace(/\d+x\d+bb/,"600x600bb"),score})}}catch(e){errors.push("iTunes: "+e.message)}})(),
  (async()=>{try{candidates.push(...await musicBrainzCandidates(track))}catch(e){errors.push("MusicBrainz: "+e.message)}})()
 ];
 await Promise.all(jobs);
 const seen=new Set();return {candidates:candidates.sort((a,b)=>b.score-a.score).filter(x=>{if(seen.has(x.url))return false;seen.add(x.url);return true}).slice(0,12),errors};
}
function renderCoverCandidates(items,errors=[]){
 const root=$("coverCandidates");if(!root)return;
 root.innerHTML=items.length?items.map((item,i)=>'<article class="cover-candidate"><img src="'+esc(item.url)+'" alt="" onerror="this.style.opacity=.2"><div class="candidate-info"><b>'+esc(item.album||item.title)+'</b><small>'+esc(item.artist||item.title)+' · '+esc(item.source)+' · совпадение '+Math.round(item.score*100)+'%</small><button class="btn use-cover" data-cover-index="'+i+'">Использовать обложку</button></div></article>').join(""):'<p class="hint">Подходящих обложек не найдено.</p>';
 if(errors.length)root.insertAdjacentHTML("beforeend",'<p class="hint">'+esc(errors.join(" · "))+'</p>');
 root.querySelectorAll("[data-cover-index]").forEach(button=>button.onclick=()=>{const item=items[Number(button.dataset.coverIndex)];if(!selected||!item)return;$("cover").value=item.url;preview();const changes={overrides:{},covers:{}};changes.covers[selected.id]=item.url;stageChanges(changes,"Обложка выбрана из "+item.source);root.innerHTML='<p class="hint">Обложка добавлена в черновик. Не забудь опубликовать изменения.</p>'});
}
$("findCover").onclick=async()=>{if(!selected)return;const button=$("findCover");button.disabled=true;notice("Ищем совпадения в Apple iTunes и MusicBrainz…");$("coverCandidates").innerHTML='<p class="hint">Идёт поиск. Для MusicBrainz соблюдается ограничение частоты запросов.</p>';try{const result=await findCoverCandidates({...selected,...effective(selected)});renderCoverCandidates(result.candidates,result.errors);notice("Поиск завершён. Выбери правильный релиз — ничего не публикуется автоматически.","good")}catch(e){notice("Не удалось найти обложки: "+e.message,"error")}finally{button.disabled=false}};

function esc(s){return String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function selectTrack(id){selected=tracks.find(t=>t.id===id);if(!selected)return;const x=effective(selected);$("trackId").textContent=selected.id;$("editFields").classList.remove("hidden");$("title").value=x.title;$("artist").value=x.artist||"";const legacyId=id.replace(/%2F/i,"/");$("cover").value=covers[id]||covers[legacyId]||"";$("preview").src=$("cover").value||"";$("coverCandidates").innerHTML="";renderList()}
function preview(){const u=$("cover").value.trim();$("preview").src=u}
async function load(){if(!api){notice("Укажи адрес Worker в поле справа сверху.");return}try{const who=await request("/api/me");me=who;const d=await request("/api/catalog");const raw=d?.tracks??d?.catalog??d?.data?.tracks??d?.data??d;const catalog=Array.isArray(raw)?raw:(Array.isArray(raw?.tracks)?raw.tracks:null);if(!catalog)throw new Error("Некорректный ответ /api/catalog: поле tracks не является массивом. Проверь версию Worker и формат опубликованного tracks.json.");tracks=catalog;overrides=d.overrides&&typeof d.overrides==="object"?d.overrides:{};covers=d.covers&&typeof d.covers==="object"?d.covers:{};restoreDraft();$("who").textContent="ONLINE · "+who.login;$("logout").hidden=false;$("loginPanel").classList.add("hidden");$("editorLayout").classList.remove("hidden");notice("Каталог загружен. Выбери трек и отредактируй его.","good");renderList();if(selected)selectTrack(selected.id)}catch(e){$("who").textContent="DISCONNECTED";$("loginPanel").classList.remove("hidden");$("editorLayout").classList.add("hidden");notice(e.message)}}
$("setApi").onclick=()=>{api=$("apiBase").value.trim().replace(/\/$/,"");localStorage.setItem("universum-admin-api",api);notice("Адрес API сохранён в этом браузере.");};
$("login").onclick=()=>{if(!base()){notice("Сначала укажи адрес Worker.");return}location.href=base()+"/auth/login"};
$("logout").onclick=async()=>{try{await request("/auth/logout",{method:"POST"})}catch{}session="";sessionStorage.removeItem("universum-admin-session");location.reload()};
$("search").oninput=()=>{visibleLimit=250;renderList()};$("moreBtn").onclick=()=>{visibleLimit+=250;renderList()};$("previewBtn").onclick=preview;$("cover").onchange=preview;$("clearCover").onclick=()=>{$("cover").value="";$("preview").removeAttribute("src")};
$("save").onclick=()=>{if(!selected)return;const id=selected.id,baseTrack=selected;const title=$("title").value.trim(),artist=$("artist").value.trim(),cover=$("cover").value.trim();if(!title){notice("Название не может быть пустым.","error");return}if(cover&&!/^https?:\/\//i.test(cover)){notice("Обложка должна быть ссылкой http(s).","error");return}
const changes={overrides:{},covers:{}},legacyId=id.replace(/%2F/i,"/");if(title===baseTrack.title&&artist===(baseTrack.artist||""))changes.overrides[id]=null;else changes.overrides[id]={title,artist};changes.covers[id]=cover||null;
stageChanges(changes,"Черновик трека сохранён");};
if(location.hash.startsWith("#session=")){session=decodeURIComponent(location.hash.slice(9));sessionStorage.setItem("universum-admin-session",session);history.replaceState({},"",location.pathname);notice("GitHub авторизация прошла. Загружаем каталог…")}
if(api)load();