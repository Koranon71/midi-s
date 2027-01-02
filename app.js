import { Sequencer, WorkerSynthesizer } from "https://esm.sh/spessasynth_lib@4.4.13?bundle";
import "./terminal.js";

const $ = id => document.getElementById(id);
const SOUND_FONT_URL = "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/684543d5e5efaef08d02be50dcda8d552478fa60/GeneralUser-GS.sf2";
const readStored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback)); } catch { return fallback; } };
const state = {
  tracks: [], filtered: [], current: -1, view: "all",
  history: (()=>{const value=readStored("universum-history",[]);return Array.isArray(value)?value:[];})(), skipHistoryUpdate: false, playlistMode: "all",
  manualCovers: {}, savedPlayback: readStored("universum-last-playback",null), pendingResumeTime: 0, lastPositionSave: 0,
  favorites: new Set(readStored("universum-favs", [])),
  covers: Object.fromEntries(Object.entries(readStored("universum-covers", {})||{}).filter(([,url])=>typeof url==="string"&&/^https?:\\/\\//i.test(url)).map(([id,url])=>[id,url.replace(/^http:\\/\\//i,"https://")])), coverColors: Object.assign({},readStored("universum-cover-colors", {})), coverColorPending: new Set(), coverMisses: Object.assign({},readStored("universum-cover-misses", {})), coverPending: new Set(), coverObserver: null,
  repeat: false, shuffle: false, sort: "title",
  midiBuffer: null, loadedId: null, enginePromise: null,
  context: null, synth: null, sequencer: null, worker: null,
  analyser: null, gain: null, timer: null, playing: false
};
const palettes = [
  ["#d8ff35","#ff4b9a","#9168ff"],["#50e4d0","#ff9b4a","#8b72ff"],
  ["#ff4b9a","#ffcf45","#5c49b8"],["#a6ffcb","#ff6b6b","#4e6dff"],
  ["#c8a7ff","#f4e65b","#ff659c"],["#ffb84a","#43d6c7","#eb4d9b"]
];
const hash = s => { let h=2166136261; for(let i=0;i<s.length;i++) h=Math.imul(h^s.charCodeAt(i),16777619); return h>>>0; };
const palette = s => palettes[hash(s)%palettes.length];
const esc = s => String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const formatTime = n => !Number.isFinite(n)||n<0 ? "0:00" : Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");
function syncPlayButtons(){
  const symbol=state.playing?"Ⅱ":"▶";
  ["playBtn","stagePlayBtn"].forEach(id=>{const button=$(id);if(button)button.textContent=symbol;});
  $("coverArt")?.classList.toggle("is-playing",state.playing);
  $("stageCoverArt")?.classList.toggle("is-playing",state.playing);
}
function hexMix(a,b,amount){
  const parse=value=>{const hex=String(value||"#000000").replace("#","");return [0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)||0);};
  const aa=parse(a),bb=parse(b);
  return "#"+aa.map((v,i)=>Math.round(v*(1-amount)+bb[i]*amount).toString(16).padStart(2,"0")).join("");
}
function applyTrackPalette(track){
  if(!track)return;
  const fallback=palette(track.title),dominant=state.coverColors[track.id]||fallback[0];
  document.documentElement.style.setProperty("--cover-a",dominant);
  document.documentElement.style.setProperty("--cover-b",hexMix(dominant,fallback[1],.38));
  document.documentElement.style.setProperty("--cover-c",hexMix(dominant,fallback[2],.48));
}
function extractDominantColor(url){
  return new Promise((resolve,reject)=>{
    const image=new Image();image.crossOrigin="anonymous";
    image.onload=()=>{
      try{
        const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});
        canvas.width=32;canvas.height=32;ctx.drawImage(image,0,0,32,32);
        const pixels=ctx.getImageData(0,0,32,32).data,buckets=new Map();
        for(let i=0;i<pixels.length;i+=4){
          const r=pixels[i],g=pixels[i+1],b=pixels[i+2],alpha=pixels[i+3],max=Math.max(r,g,b),min=Math.min(r,g,b),light=(r+g+b)/3;
          if(alpha<160||light<24||light>238||max-min<13)continue;
          const key=[r>>5,g>>5,b>>5].join(",");
          const entry=buckets.get(key)||{count:0,r:0,g:0,b:0};entry.count++;entry.r+=r;entry.g+=g;entry.b+=b;buckets.set(key,entry);
        }
        const best=[...buckets.values()].sort((a,b)=>b.count-a.count)[0];
        if(!best)return resolve(null);
        const hex=value=>Math.round(value).toString(16).padStart(2,"0");
        resolve("#"+hex(best.r/best.count)+hex(best.g/best.count)+hex(best.b/best.count));
      }catch(error){reject(error);}
    };
    image.onerror=()=>reject(new Error("Cover image could not be sampled"));image.src=url;
  });
}
async function updateDominantCoverColor(track,url){
  if(!track||!url||state.coverColors[track.id]||state.coverColorPending.has(track.id))return;
  state.coverColorPending.add(track.id);
  try{
    const color=await extractDominantColor(url);
    if(color){
      state.coverColors[track.id]=color;
      try{localStorage.setItem("universum-cover-colors",JSON.stringify(state.coverColors));}catch{}
      if(state.tracks[state.current]?.id===track.id)applyTrackPalette(track);
    }
  }catch(error){console.debug("Cover palette extraction unavailable:",error.message);}
  finally{state.coverColorPending.delete(track.id);}
}

window.addEventListener("universum-toast",event=>toast(event.detail));
function toast(message) {
  $("toast").textContent=message;
  $("toast").classList.add("show");
  setTimeout(()=>$("toast").classList.remove("show"),2600);
}
function artStyle(track) {
  const p=palette(track.title);
  return `--a:${p[0]};--b:${p[1]};--c:${p[2]};--layout:${hash(track.id)%4}`;
}
function render() {
  const libraryScrollTop=document.querySelector(".library")?.scrollTop||0;
  const q=$("searchInput").value.trim().toLowerCase();
  let source=state.tracks;
  if(state.view==="history") source=state.history.map(id=>state.tracks.find(t=>t.id===id)).filter(Boolean);
  else if(state.view==="favorites") source=state.tracks.filter(t=>state.favorites.has(t.id));
  state.filtered=source.filter(t=>!q||(t.title+" "+t.artist).toLowerCase().includes(q));
  if(state.view!=="history") state.filtered.sort((a,b)=>state.sort==="title"?a.title.localeCompare(b.title,"ru"):a.id.localeCompare(b.id));
  $("playerTab").hidden=state.view!=="player";
  document.querySelector(".library").classList.toggle("player-mode",state.view==="player");
  document.querySelector(".workspace").classList.toggle("player-mode",state.view==="player");
  $("allCount").textContent=state.tracks.length;
  $("favCount").textContent=state.favorites.size;
  $("historyCount").textContent=state.history.length;
  $("resultLabel").textContent=state.filtered.length+" "+(state.view==="history"?"НЕДАВНО СЛУШАЛИ":"ОБЪЕКТОВ В КОЛЛЕКЦИИ");
  $("emptyState").hidden=state.filtered.length!==0;
  const emptyCopy={history:["История пока пуста","Здесь появятся недавно прослушанные треки."],favorites:["Избранное пока пусто","Сохраняй любимые композиции сердечком."]};
  const empty=emptyCopy[state.view]||["Здесь пока тихо.","Попробуй изменить запрос."];
  $("emptyState").querySelector("b").textContent=empty[0];
  $("emptyState").querySelector("span").textContent=empty[1];
  $("tiles").innerHTML=state.filtered.map(t=>`
    <article class="track-card ${state.current>=0&&state.tracks[state.current].id===t.id?"playing":""}" data-id="${esc(t.id)}">
      <div class="tile-art ${state.covers[t.id]?"has-image":""}" data-layout="${hash(t.id)%4}" style="${artStyle(t)};--cover-image:url(${state.covers[t.id]||"none"})"><span>☺</span><i></i></div>
      <button class="tile-play" data-play="${esc(t.id)}" aria-label="Слушать ${esc(t.title)}">▶</button>
      <div class="tile-title" title="${esc(t.title)}">${esc(t.title)}</div>
      <div class="tile-sub" title="${esc(t.artist)}">${esc(t.artist||"MIDI OBJECT")}</div>
      <div class="tile-actions"><button class="tile-fav ${state.favorites.has(t.id)?"active":""}" data-fav="${esc(t.id)}" aria-label="В избранное">♡</button></div>
    </article>`
  ).join("");
  if(state.coverObserver) state.coverObserver.disconnect();
  if("IntersectionObserver" in window){
    state.coverObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{
      if(!entry.isIntersecting)return;
      const track=state.tracks.find(t=>t.id===entry.target.dataset.id);
      if(track) void loadCover(track);
      state.coverObserver.unobserve(entry.target);
    }),{root:document.querySelector(".library"),rootMargin:"180px"});
    document.querySelectorAll(".track-card").forEach(card=>{
      const id=card.dataset.id;
      if(!state.covers[id]&&!hasFreshCoverMiss(id)) state.coverObserver.observe(card);
    });
  }else{
    state.filtered.slice(0,8).forEach(track=>void loadCover(track));
  }
  if(state.view!=="player") requestAnimationFrame(()=>{const library=document.querySelector(".library");const savedScroll=Number(readStored("universum-library-scroll",0))||0;if(library)library.scrollTop=libraryScrollTop||savedScroll;});
}
function updatePlayer() {
  const t=state.tracks[state.current];
  if(!t)return;
  $("playerTitle").textContent=t.title;
  $("playerArtist").textContent=t.artist||"MIDI FILE";
  $("trackCategory").textContent="MIDI";
  const secretAccess=$("playerTerminalAccess");
  if(secretAccess) secretAccess.hidden=t.title.toLowerCase().replace(/[’‘]/g,"'")!=="she's too much";
  $("likeCurrent").classList.toggle("active",state.favorites.has(t.id));
  $("stageTitle").textContent=t.title;
  $("stageArtist").textContent=t.artist||"MIDI FILE";
  $("stageLikeBtn").classList.toggle("active",state.favorites.has(t.id));
  applyTrackPalette(t);
  $("coverArt").style.backgroundImage=state.covers[t.id]?'url("'+state.covers[t.id]+'")':"linear-gradient(135deg,var(--cover-a),var(--cover-b) 55%,var(--cover-c))";
  $("coverArt").classList.toggle("has-image",Boolean(state.covers[t.id]));
  $("coverArt").dataset.layout=hash(t.id)%4;
  $("stageCoverArt").style.backgroundImage=state.covers[t.id]?'url("'+state.covers[t.id]+'")':"";
  $("stageCoverArt").classList.toggle("has-image",Boolean(state.covers[t.id]));
  syncPlayButtons();
  if(state.covers[t.id])void updateDominantCoverColor(t,state.covers[t.id]);
  void loadCover(t);
  document.querySelectorAll(".track-card").forEach(el=>el.classList.toggle("playing",el.dataset.id===t.id));
}
function savePlaybackState(positionOverride){
  const track=state.tracks[state.current];if(!track)return;
  const current=state.sequencer&&state.activeSequenceId===track.id?Number(state.sequencer.currentTime)||0:(state.pendingResumeTime||0);
  const snapshot={trackId:track.id,time:Math.max(0,Number.isFinite(positionOverride)?positionOverride:current)};
  state.savedPlayback=snapshot;
  try{localStorage.setItem("universum-last-playback",JSON.stringify(snapshot));}catch{}
}
function saveHistory(){localStorage.setItem("universum-history",JSON.stringify(state.history));$("historyCount").textContent=state.history.length;}
function addHistory(id){state.history=[id,...state.history.filter(x=>x!==id)].slice(0,50);saveHistory();if(state.view==="history")render();}
let itunesRequestId=0;
const COVER_MISS_TTL=7*24*60*60*1000;
let musicBrainzQueue=Promise.resolve();
let lastMusicBrainzRequest=0;

function normalizeCoverText(value){
  return String(value||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9а-яё]+/gi," ").trim().replace(/\s+/g," ");
}
function coverSimilarity(a,b){
  const left=normalizeCoverText(a),right=normalizeCoverText(b);
  if(!left||!right)return 0;
  if(left===right)return 1;
  if(left.includes(right)||right.includes(left)){
    const ratio=Math.min(left.length,right.length)/Math.max(left.length,right.length);
    if(ratio>=.62)return .88;
  }
  const aa=new Set(left.split(/\s+/).filter(Boolean));
  const bb=new Set(right.split(/\s+/).filter(Boolean));
  const intersection=[...aa].filter(token=>bb.has(token)).length;
  const union=new Set([...aa,...bb]).size;
  return union?intersection/union:0;
}
function searchItunes(term,entity="song"){
  return new Promise((resolve,reject)=>{
    const callback="universumItunesCallback"+(++itunesRequestId);
    const script=document.createElement("script");
    let timeout;
    const cleanup=()=>{clearTimeout(timeout);delete window[callback];script.remove();};
    const finish=(error,data)=>{cleanup();error?reject(error):resolve(data);};
    timeout=setTimeout(()=>finish(new Error("iTunes artwork lookup timed out")),12000);
    window[callback]=data=>finish(null,data);
    script.onerror=()=>finish(new Error("iTunes artwork request failed"));
    script.src="https://itunes.apple.com/search?term="+encodeURIComponent(term)+"&entity="+encodeURIComponent(entity)+"&limit=20&callback="+callback;
    document.head.appendChild(script);
  });
}
function coverMatch(results,track,entity="song"){
  let best=null,bestScore=0;
  for(const item of results||[]){
    const title=entity==="album"?item.collectionName:item.trackName;
    const titleScore=coverSimilarity(track.title,title);
    if(titleScore<.68)continue;
    const artistScore=track.artist?coverSimilarity(track.artist,item.artistName):0;
    let score=track.artist?titleScore*.78+artistScore*.22:titleScore;
    if(titleScore===1)score+=.12;
    if(track.artist&&artistScore<.15&&titleScore<1)score-=.12;
    if(score>bestScore){bestScore=score;best=item;}
  }
  return bestScore>=.76?best:null;
}
function artworkUrl(item){
  return item?.artworkUrl100?.replace(/\d+x\d+bb/,"600x600bb")||null;
}
async function findItunesCover(track){
  const terms=[(String(track.title||"")+" "+String(track.artist||"")).trim(),String(track.title||"")].filter(Boolean);
  for(const term of [...new Set(terms)]){
    const data=await searchItunes(term,"song");
    const match=coverMatch(data.results,track,"song");
    const url=artworkUrl(match);
    if(url)return url;
  }
  const albumData=await searchItunes((String(track.title||"")+" "+String(track.artist||"")).trim(),"album");
  return artworkUrl(coverMatch(albumData.results,track,"album"));
}
function requestMusicBrainz(url){
  const request=musicBrainzQueue.then(async()=>{
    for(let attempt=0;attempt<3;attempt++){
      const wait=Math.max(0,1100-(Date.now()-lastMusicBrainzRequest));
      if(wait)await new Promise(resolve=>setTimeout(resolve,wait));
      lastMusicBrainzRequest=Date.now();
      const response=await fetch(url,{headers:{"Accept":"application/json"}});
      if(![429,502,503,504].includes(response.status)||attempt===2)return response;
      await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));
    }
  });
  musicBrainzQueue=request.catch(()=>undefined);
  return request;
}
async function findSoundCloudCover(track){
  const url=track.soundcloudUrl||track.soundcloud_url||track.soundcloud;
  if(typeof url!=="string"||!/^https?:\/\/(www\.)?soundcloud\.com\//i.test(url))return null;
  const endpoint="https://soundcloud.com/oembed?format=json&url="+encodeURIComponent(url);
  const response=await fetch(endpoint);
  if(!response.ok)throw new Error("SoundCloud oEmbed request failed: "+response.status);
  const data=await response.json();
  return typeof data.thumbnail_url==="string"?data.thumbnail_url:null;
}
async function findMusicBrainzCover(track){
  const safeTitle=String(track.title||"").replace(/(["\\])/g,"\\$1");
  const query=encodeURIComponent('recording:"'+safeTitle+'"');
  const search=await requestMusicBrainz("https://musicbrainz.org/ws/2/recording/?query="+query+"&fmt=json&limit=10");
  if(!search.ok)throw new Error("MusicBrainz recording search failed: "+search.status);
  const recordings=(await search.json()).recordings||[];
  const ranked=recordings.map(recording=>{
    const credits=(recording["artist-credit"]||[]).map(part=>typeof part==="string"?part:(part.name||part.artist?.name||"")).join(" ");
    const titleScore=coverSimilarity(track.title,recording.title);
    const artistScore=track.artist?coverSimilarity(track.artist,credits):0;
    const score=track.artist?titleScore*.8+artistScore*.2:titleScore;
    return {recording,score,titleScore};
  }).filter(item=>item.titleScore>=.88&&item.score>=.72).sort((a,b)=>b.score-a.score);
  const match=ranked[0]?.recording;
  if(!match?.id)return null;

  const details=await requestMusicBrainz("https://musicbrainz.org/ws/2/recording/"+match.id+"?inc=releases+release-groups+artist-credits&fmt=json");
  if(!details.ok)throw new Error("MusicBrainz recording lookup failed: "+details.status);
  const data=await details.json();
  const groups=data["release-groups"]||[];
  if(!groups.length){
    for(const release of data.releases||[]){
      const group=release["release-group"];
      if(group?.id&&!groups.some(item=>item.id===group.id))groups.push(group);
    }
  }
  groups.sort((a,b)=>{
    const rank=group=>(group["primary-type"]==="Album"?0:group["primary-type"]==="Single"?1:group["primary-type"]==="EP"?2:3);
    return rank(a)-rank(b);
  });
  for(const group of groups.slice(0,8)){
    const art=await fetch("https://coverartarchive.org/release-group/"+group.id,{headers:{"Accept":"application/json"}});
    if(!art.ok)continue;
    const artwork=await art.json();
    const front=(artwork.images||[]).find(image=>image.front)||(artwork.images||[])[0];
    const url=front?.thumbnails?.["500"]||front?.thumbnails?.large||front?.image;
    if(url)return url;
  }
  return null;
}
function hasFreshCoverMiss(id){
  const missedAt=Number(state.coverMisses?.[id]||0);
  return missedAt>0&&Date.now()-missedAt<COVER_MISS_TTL;
}
async function loadCover(track){
  const legacyId=track.id.replace(/%2F/i,"/");
  const manualCover=state.manualCovers[track.id]||state.manualCovers[legacyId];
  if(manualCover){state.covers[track.id]=manualCover;applyCover(track);void updateDominantCoverColor(track,manualCover);return;}
  const savedCover=state.covers[track.id]||state.covers[legacyId];
  if(savedCover){state.covers[track.id]=savedCover;applyCover(track);void updateDominantCoverColor(track,savedCover);return;}
  if(hasFreshCoverMiss(track.id)||state.coverPending.has(track.id))return;
  state.coverPending.add(track.id);
  let coverUrl=null;
  try{
    try{coverUrl=await findItunesCover(track);}catch(error){console.warn("iTunes cover lookup failed:",track.title,error);}
    if(!coverUrl){
      try{coverUrl=await findSoundCloudCover(track);}catch(error){console.warn("SoundCloud cover lookup failed:",track.title,error);}
    }
    if(!coverUrl){
      try{coverUrl=await findMusicBrainzCover(track);}catch(error){console.warn("MusicBrainz cover lookup failed:",track.title,error);}
    }
    if(typeof coverUrl==="string")coverUrl=coverUrl.replace(/^http:\\/\\//i,"https://");
  }finally{
    state.coverPending.delete(track.id);
    if(coverUrl){
      state.covers[track.id]=coverUrl;
      delete state.coverMisses[track.id];
    }else{
      state.coverMisses[track.id]=Date.now();
    }
    try{
      localStorage.setItem("universum-covers",JSON.stringify(state.covers));
      localStorage.setItem("universum-cover-misses",JSON.stringify(state.coverMisses));
    }catch(error){console.warn("Could not cache artwork:",error);}
    applyCover(track);
    if(coverUrl)void updateDominantCoverColor(track,coverUrl);
  }
}
function applyCover(track){
  const url=state.covers[track.id]||null;
  const card=[...document.querySelectorAll(".track-card")].find(el=>el.dataset.id===track.id);
  const tile=card?.querySelector(".tile-art");
  if(tile){
    tile.classList.toggle("has-image",Boolean(url));
    tile.style.setProperty("--cover-image",url?'url("'+url+'")':"none");
    tile.style.backgroundImage=url?'url("'+url+'")':"";
  }
  if(state.tracks[state.current]?.id!==track.id)return;
  const art=$("coverArt");
  art.classList.toggle("has-image",Boolean(url));
  art.style.backgroundImage=url?'url("'+url+'")':"linear-gradient(135deg,var(--cover-a),var(--cover-b) 55%,var(--cover-c))";
  art.dataset.layout=hash(track.id)%4;
  art.classList.toggle("is-playing",state.playing);
  const stageArt=$("stageCoverArt");
  if(stageArt){stageArt.classList.toggle("has-image",Boolean(url));stageArt.style.backgroundImage=url?'url("'+url+'")':"";}
  if(url)void updateDominantCoverColor(track,url);
}
function saveFavorites() {
  localStorage.setItem("universum-favs",JSON.stringify([...state.favorites]));
  $("favCount").textContent=state.favorites.size;
  const current=state.tracks[state.current];
  if(current){
    $("likeCurrent").classList.toggle("active",state.favorites.has(current.id));
    $("stageLikeBtn").classList.toggle("active",state.favorites.has(current.id));
  }
  render();
}
async function loadLibrary() {
  try {
    $("libraryStatus").textContent="ЧИТАЕМ КОЛЛЕКЦИЮ";
    const response=await fetch("./tracks.json?v="+Date.now(),{cache:"no-store"});
    if(!response.ok) throw new Error("tracks.json: "+response.status);
    state.tracks=await response.json();
    try {
      const overridesResponse=await fetch("./track-overrides.json?v="+Date.now(),{cache:"no-store"});
      if(overridesResponse.ok){
        const overrides=await overridesResponse.json();
        for(const track of state.tracks){
          const override=overrides?.[track.id]??overrides?.[track.id.replace(/%2F/i,"/")];
          if(override&&typeof override==="object"){
            if(typeof override.title==="string"&&override.title.trim()) track.title=override.title.trim();
            if(typeof override.artist==="string") track.artist=override.artist.trim();
          }
        }
      }
    } catch(error) { console.warn("Track overrides unavailable:",error.message); }
    if(!state.tracks.length) throw new Error("Каталог пуст");
    const coverResponse=await fetch("./covers.json?v="+Date.now(),{cache:"no-store"});
    if(coverResponse.ok){
      const manual=await coverResponse.json();
      state.manualCovers=Object.fromEntries(Object.entries(manual||{}).filter(([id,url])=>typeof id==="string"&&typeof url==="string"&&/^https?:\/\//i.test(url)).map(([id,url])=>[id,url.replace(/^http:\/\//i,"https://")]));
      Object.assign(state.covers,state.manualCovers);
    }
    const validIds=new Set(state.tracks.map(track=>track.id));
    state.history=state.history.filter(id=>validIds.has(id));
    saveHistory();
    $("trackCount").textContent=state.tracks.length;
    $("libraryStatus").textContent="ONLINE";
    $("engineStatus").textContent="READY";
    const saved=state.savedPlayback;
    if(saved&&validIds.has(saved.trackId)) await choose(saved.trackId,false,Number(saved.time)||0);
    else render();
    requestAnimationFrame(()=>{document.querySelector(".library").scrollTop=Number(readStored("universum-library-scroll",0))||0;});
  } catch(error) {
    $("libraryStatus").textContent="КОЛЛЕКЦИЯ НЕ НАЙДЕНА";
    $("tiles").innerHTML='<div class="loading-tiles">Не удалось загрузить tracks.json. Проверь, что сайт открыт через GitHub Pages или локальный сервер.</div>';
    console.error(error);
  }
}
async function ensureEngine() {
  if(state.synth) return;
  if(state.enginePromise) return state.enginePromise;
  state.enginePromise=(async()=>{
    $("engineStatus").textContent="ЗАГРУЖАЕМ SOUNDfont · 0%";
    const response=await fetch(SOUND_FONT_URL);
    if(!response.ok) throw new Error("SoundFont request failed: "+response.status);
    const total=Number(response.headers.get("content-length"))||0;
    const reader=response.body?.getReader();
    let bytes=0,parts=[];
    if(reader) {
      while(true) {
        const {done,value}=await reader.read();
        if(done) break;
        parts.push(value);bytes+=value.length;
        if(total) $("engineStatus").textContent="SOUNDFONT · "+Math.round(bytes/total*100)+"%";
      }
      const joined=new Uint8Array(bytes);let offset=0;
      for(const part of parts){joined.set(part,offset);offset+=part.length;}
      state.soundFontBuffer=joined.buffer;
    } else state.soundFontBuffer=await response.arrayBuffer();

    state.context=new AudioContext();
    await WorkerSynthesizer.registerPlaybackWorklet(state.context);
    state.worker=new Worker(new URL("./synth-worker.js",import.meta.url),{type:"module"});
    state.synth=new WorkerSynthesizer(state.context,state.worker.postMessage.bind(state.worker));
    state.worker.addEventListener("message",event=>state.synth.handleWorkerMessage(event.data));
    state.analyser=state.context.createAnalyser();
    state.analyser.fftSize=2048;
    state.gain=state.context.createGain();
    state.gain.gain.value=Number($("volume").value);
    state.synth.connect(state.analyser);
    state.analyser.connect(state.gain);
    state.gain.connect(state.context.destination);
    await state.synth.isReady;
    await state.synth.soundBankManager.addSoundBank(state.soundFontBuffer,"main");
    state.sequencer=new Sequencer(state.synth);
    state.sequencer.eventHandler.addEvent("songChange","universum-song-change",()=>{
      syncDuration();
    });
    state.sequencer.eventHandler.addEvent("songEnded","universum-song-ended",()=>{
      state.playing=false;
      $("coverArt").classList.remove("is-playing");
      syncPlayButtons();
      if(!state.repeat) $("engineStatus").textContent="FINISHED";
    });
    $("engineStatus").textContent="SYNTH READY";
    $("engineStatus").title="GeneralUser GS 2.0.3 · S. Christian Collins";
  })();
  try { await state.enginePromise; }
  catch(error) {
    state.enginePromise=null;
    state.synth=null;
    $("engineStatus").textContent="SYNTH ERROR";
    console.error(error);
    throw error;
  }
}
async function loadMidi(track) {
  if(state.loadedId===track.id && state.midiBuffer) return;
  $("engineStatus").textContent="ЗАГРУЖАЕМ MIDI";
  const response=await fetch("./"+track.url);
  if(!response.ok) throw new Error("MIDI file not found: "+track.url);
  state.midiBuffer=await response.arrayBuffer();
  state.loadedId=track.id;
}
function syncDuration() {
  if(!state.sequencer)return;
  const duration=state.sequencer.duration||0;
  $("duration").textContent=formatTime(duration);
  $("currentTime").textContent=formatTime(state.sequencer.currentTime||0);
  $("progress").value=duration?Math.round((state.sequencer.currentTime/duration)*1000):0;
  $("stageDuration").textContent=formatTime(duration);
  $("stageCurrentTime").textContent=formatTime(state.sequencer.currentTime||0);
  $("stageProgress").value=duration?Math.round((state.sequencer.currentTime/duration)*1000):0;
}
async function choose(id,autoplay=false,resumeAt=0) {
  const index=state.tracks.findIndex(t=>t.id===id);
  if(index<0)return;
  state.current=index;
  state.pendingResumeTime=Math.max(0,Number(resumeAt)||0);
  savePlaybackState(state.pendingResumeTime);
  state.midiBuffer=null;
  state.loadedId=null;
  if(state.sequencer){state.sequencer.pause();state.sequencer.currentTime=0;}
  state.playing=false;
  $("playBtn").textContent="▶";
  $("currentTime").textContent="0:00";
  $("duration").textContent="--:--";
  $("progress").value=0;
  $("stageProgress").value=0;
  $("stageCurrentTime").textContent="0:00";
  $("stageDuration").textContent="--:--";
  syncPlayButtons();
  updatePlayer();render();
  $("engineStatus").textContent="SELECTED";
  try {
    await loadMidi(state.tracks[index]);
    $("engineStatus").textContent="READY";
    if(autoplay) await startPlayback();
  } catch(error) {
    $("engineStatus").textContent="MIDI FILE ERROR";
    toast("Не удалось загрузить этот MIDI-файл");
    console.error(error);
  }
}
async function startPlayback() {
  if(state.current<0) {
    if(state.tracks.length) await choose(state.tracks[0].id,true);
    return;
  }
  try {
    const track=state.tracks[state.current];
    if(!state.midiBuffer || state.loadedId!==track.id) await loadMidi(track);
    await ensureEngine();
    await state.context.resume();
    if(state.sequencer && state.activeSequenceId===track.id && !state.sequencer.paused) {
      state.sequencer.pause();
      state.playing=false;
      $("coverArt").classList.remove("is-playing");
      syncPlayButtons();
      return;
    }
    if(state.activeSequenceId!==track.id) {
      state.sequencer.loopCount=state.repeat?Infinity:0;
      state.sequencer.loadNewSongList([{binary:state.midiBuffer,fileName:track.title}]);
      state.activeSequenceId=track.id;
      if(state.pendingResumeTime>0){state.sequencer.currentTime=Math.min(state.pendingResumeTime,Math.max(0,state.sequencer.duration||state.pendingResumeTime));state.pendingResumeTime=0;}
    }
    state.sequencer.loopCount=state.repeat?Infinity:0;
    state.sequencer.play();
    state.playing=true;
    if(state.skipHistoryUpdate) state.skipHistoryUpdate=false;
    else addHistory(track.id);
    $("coverArt").classList.add("is-playing");
    syncPlayButtons();
    $("engineStatus").textContent="PLAYING";
    setTimeout(syncDuration,120);
  } catch(error) {
    state.playing=false;
    syncPlayButtons();
    $("engineStatus").textContent="PLAYBACK ERROR";
    toast("Не удалось запустить синтезатор: "+error.message);
    console.error(error);
  }
}
function playbackTracks(){
  if(state.playlistMode==="favorites"){
    const favorites=state.tracks.filter(track=>state.favorites.has(track.id));
    if(favorites.length)return favorites;
  }
  return state.tracks;
}
function next(random=false) {
  const tracks=playbackTracks();
  if(!tracks.length)return;
  const currentId=state.tracks[state.current]?.id;
  const currentIndex=tracks.findIndex(track=>track.id===currentId);
  let index;
  if(random||state.shuffle){
    index=Math.floor(Math.random()*tracks.length);
    if(tracks.length>1&&tracks[index].id===currentId) index=(index+1+Math.floor(Math.random()*(tracks.length-1)))%tracks.length;
  }else index=currentIndex<0?0:(currentIndex+1)%tracks.length;
  void choose(tracks[index].id,true);
}
function previous() {
  if(state.current<0)return;
  if(state.sequencer && state.sequencer.currentTime>3) {
    state.sequencer.currentTime=0;syncDuration();return;
  }
  const currentId=state.tracks[state.current]?.id;
  const history=state.history||[];
  const historyIndex=history.indexOf(currentId);
  const previousId=history[historyIndex<0?0:historyIndex+1];
  if(previousId&&state.tracks.some(track=>track.id===previousId)){
    state.skipHistoryUpdate=true;
    void choose(previousId,true);
    return;
  }
  const tracks=playbackTracks();
  if(!tracks.length)return;
  const index=tracks.findIndex(track=>track.id===currentId);
  void choose(tracks[index<=0?tracks.length-1:index-1].id,true);
}
function updateClock() {
  if(!state.sequencer)return;
  if(!state.sequencer.paused) {
    state.playing=true;
    $("coverArt").classList.add("is-playing");
    syncPlayButtons();
  } else if(state.playing) {
    state.playing=false;
    $("coverArt").classList.remove("is-playing");
    syncPlayButtons();
  }
  syncDuration();
  if(Date.now()-state.lastPositionSave>1000){savePlaybackState();state.lastPositionSave=Date.now();}
}
function drawPlayerVisualizer(){
  const canvas=$("playerVisualizer");
  if(!canvas) return;
  const ctx=canvas.getContext("2d");
  let width=0,height=0,dpr=1,phase=0;
  const bins=new Uint8Array(128);

  function resize(){
    const rect=canvas.getBoundingClientRect();
    const nextWidth=Math.round(rect.width);
    const nextHeight=Math.round(rect.height);
    const nextDpr=window.devicePixelRatio||1;

    if(nextWidth<=0||nextHeight<=0) return false;

    if(nextWidth!==width||nextHeight!==height||nextDpr!==dpr){
      width=nextWidth;
      height=nextHeight;
      dpr=nextDpr;
      canvas.width=Math.max(1,Math.floor(width*dpr));
      canvas.height=Math.max(1,Math.floor(height*dpr));
      ctx.setTransform(dpr,0,0,dpr,0,0);
    }
    return true;
  }

  function frame(){
    if(!resize()){
      requestAnimationFrame(frame);
      return;
    }

    phase += state.playing ? 0.075 : 0.025;
    ctx.clearRect(0,0,width,height);

    if(state.analyser&&state.playing) state.analyser.getByteFrequencyData(bins);
    else bins.fill(0);

    const styles=getComputedStyle(document.documentElement);
    const first=styles.getPropertyValue("--cover-a").trim()||"#d8ff35";
    const second=styles.getPropertyValue("--cover-b").trim()||"#ff4b9a";
    const third=styles.getPropertyValue("--cover-c").trim()||"#9676ff";
    const gradient=ctx.createLinearGradient(0,0,width,height);
    gradient.addColorStop(0,first);
    gradient.addColorStop(.52,second);
    gradient.addColorStop(1,third);

    const count=88,gap=3;
    const barWidth=Math.max(2,(width-gap*(count-1))/count);
    const center=height*.5;

    for(let i=0;i<count;i++){
      const sample=state.playing
        ? Math.pow(bins[Math.min(127,Math.floor(i/count*128))]/255,.72)
        : .08+((Math.sin(i*.31+phase)+1)*.055);

      const contour=.68+.32*Math.sin(Math.PI*(i+.5)/count);
      const barHeight=height*(.62+sample*.27)*contour;
      const x=i*(barWidth+gap);
      const y=center-barHeight*.5;

      ctx.globalAlpha=.28+sample*.48;
      ctx.fillStyle=gradient;
      ctx.shadowBlur=14+sample*13;
      ctx.shadowColor=first;
      ctx.fillRect(x,y,barWidth,barHeight);

      ctx.globalAlpha=.5+sample*.35;
      ctx.fillRect(x,y,barWidth,Math.max(2,barWidth*.7));
      ctx.fillRect(x,y+barHeight-Math.max(2,barWidth*.7),barWidth,Math.max(2,barWidth*.7));
    }

    ctx.globalAlpha=1;
    ctx.shadowBlur=0;
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}
function drawVisualizer() {
  const canvas=$("visualizer"),ctx=canvas.getContext("2d");
  let width=0,height=0,dpr=1;
  function resize() {
    dpr=window.devicePixelRatio||1;
    width=canvas.clientWidth;height=canvas.clientHeight;
    canvas.width=Math.max(1,Math.floor(width*dpr));
    canvas.height=Math.max(1,Math.floor(height*dpr));
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  resize();window.addEventListener("resize",resize);
  const data=new Uint8Array(1024);
  let phase=0;
  function frame() {
    phase+=.035;
    ctx.clearRect(0,0,width,height);
    const active=state.analyser;
    if(active) active.getByteTimeDomainData(data);
    const color=getComputedStyle(document.documentElement).getPropertyValue("--cover-b").trim()||"#ff4b9a";
    ctx.beginPath();
    for(let x=0;x<width;x++) {
      let y=height/2;
      if(active) {
        const sample=data[Math.min(data.length-1,Math.floor(x/Math.max(1,width)*data.length))];
        y+=(sample-128)*.72;
      } else y+=Math.sin(x*.045+phase*2)*Math.sin(x*.012+phase)*7;
      if(x===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    }
    ctx.strokeStyle=color;ctx.lineWidth=2.4;ctx.shadowBlur=15;ctx.shadowColor=color;ctx.stroke();ctx.shadowBlur=0;
    ctx.beginPath();ctx.moveTo(0,height/2);ctx.lineTo(width,height/2);
    ctx.strokeStyle=color+"35";ctx.lineWidth=1;ctx.stroke();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

$("tiles").addEventListener("click",event=>{
  const fav=event.target.closest("[data-fav]");
  const playButton=event.target.closest("[data-play]");
  const card=event.target.closest(".track-card");
  if(fav) {
    const id=fav.dataset.fav;
    state.favorites.has(id)?state.favorites.delete(id):state.favorites.add(id);
    saveFavorites();event.stopPropagation();return;
  }
  if(playButton){state.playlistMode=state.view==="favorites"?"favorites":"all";void choose(playButton.dataset.play,true);return;}
  if(card){state.playlistMode=state.view==="favorites"?"favorites":"all";void choose(card.dataset.id,false);}
});
document.querySelectorAll(".nav-item").forEach(button=>button.addEventListener("click",()=>{
  state.view=button.dataset.view;
  if(state.view==="favorites") state.playlistMode="favorites";
  else if(state.view==="all") state.playlistMode="all";
  document.querySelectorAll(".nav-item").forEach(item=>item.classList.toggle("active",item===button));
  const titles={all:"Коллекция",favorites:"Избранное<span>♡</span>",history:"История<span>↶</span>",player:"Плеер<span>♫</span>"};
  $("viewTitle").innerHTML=titles[state.view]||titles.all;
  $("sortButton").hidden=state.view==="history"||state.view==="player";
  $("viewSubtitle").textContent="";
  render();
}));
$("searchInput").addEventListener("input",render);
$("sortButton").addEventListener("click",()=>{
  state.sort=state.sort==="title"?"added":"title";
  $("sortButton").textContent=state.sort==="title"?"НАЗВАНИЕ ↕":"ДОБАВЛЕНИЕ ↕";
  render();
});
$("playBtn").addEventListener("click",()=>void startPlayback());
$("stagePlayBtn").addEventListener("click",()=>void startPlayback());
$("stagePrevBtn").addEventListener("click",previous);
$("stageNextBtn").addEventListener("click",()=>next());
$("stageLikeBtn").addEventListener("click",()=>{
  const track=state.tracks[state.current];if(!track)return;
  state.favorites.has(track.id)?state.favorites.delete(track.id):state.favorites.add(track.id);
  saveFavorites();
  $("stageLikeBtn").classList.toggle("active",state.favorites.has(track.id));
  $("likeCurrent").classList.toggle("active",state.favorites.has(track.id));
});
$("stageProgress").addEventListener("input",event=>{
  if(state.sequencer&&state.sequencer.duration){
    state.sequencer.currentTime=Number(event.target.value)/1000*state.sequencer.duration;
    syncDuration();
  }
});
$("stageVolume").addEventListener("input",event=>{
  $("volume").value=event.target.value;
  if(state.gain)state.gain.gain.setTargetAtTime(Number(event.target.value),state.context.currentTime,.02);
});
$("nextBtn").addEventListener("click",()=>next());
$("prevBtn").addEventListener("click",previous);
function toggleShuffle(){
  state.shuffle=!state.shuffle;
  ["shuffleBtn","stageShuffleBtn"].forEach(id=>$(id)?.classList.toggle("active",state.shuffle));
}
$("shuffleBtn").addEventListener("click",toggleShuffle);
$("stageShuffleBtn").addEventListener("click",toggleShuffle);

$("repeatBtn").addEventListener("click",()=>{
  state.repeat=!state.repeat;
  $("repeatBtn").classList.toggle("active",state.repeat);
  if(state.sequencer)state.sequencer.loopCount=state.repeat?Infinity:0;
});
$("likeCurrent").addEventListener("click",()=>{
  const track=state.tracks[state.current];if(!track)return;
  state.favorites.has(track.id)?state.favorites.delete(track.id):state.favorites.add(track.id);
  saveFavorites();
  $("likeCurrent").classList.toggle("active",state.favorites.has(track.id));
});
$("progress").addEventListener("input",event=>{
  if(state.sequencer && state.sequencer.duration) {
    state.sequencer.currentTime=Number(event.target.value)/1000*state.sequencer.duration;
    syncDuration();
  }
});
$("volume").addEventListener("input",event=>{
  $("stageVolume").value=event.target.value;
  if(state.gain)state.gain.gain.setTargetAtTime(Number(event.target.value),state.context.currentTime,.02);
});
document.addEventListener("keydown",event=>{
  const active=document.activeElement,tag=active?.tagName||"";
  if(event.key==="/"&&active!==$("searchInput")&&!["INPUT","TEXTAREA","SELECT"].includes(tag)&&!active?.isContentEditable){event.preventDefault();$("searchInput").focus();return;}
  if(["INPUT","TEXTAREA","SELECT"].includes(tag)||active?.isContentEditable)return;
  if(event.code==="Space"){event.preventDefault();void startPlayback();return;}
  if((event.key==="ArrowLeft"||event.key==="ArrowRight")&&state.sequencer?.duration){event.preventDefault();const delta=event.key==="ArrowRight"?5:-5;state.sequencer.currentTime=Math.max(0,Math.min(state.sequencer.duration,state.sequencer.currentTime+delta));syncDuration();savePlaybackState();}
});
document.querySelector(".library").addEventListener("scroll",()=>{if(state.view!=="player"){try{localStorage.setItem("universum-library-scroll",String(document.querySelector(".library").scrollTop));}catch{}}},{passive:true});
window.addEventListener("pagehide",()=>savePlaybackState());
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")savePlaybackState();});
async function downloadCollection(){
  const button=$("downloadCollection");if(!button||!state.tracks.length)return;
  const original=button.textContent;button.disabled=true;
  try{
    button.textContent="ПОДГОТОВКА…";
    const module=await import("https://esm.sh/jszip@3.10.1?bundle");
    const Zip=module.default,zip=new Zip(),failed=[];let done=0;
    for(let start=0;start<state.tracks.length;start+=8){
      const batch=state.tracks.slice(start,start+8);
      await Promise.all(batch.map(async track=>{
        try{
          const response=await fetch("./"+track.url);
          if(!response.ok)throw new Error(String(response.status));
          const decoded=decodeURIComponent(track.url).replace(/\\/g,"/");
          const parts=decoded.split("/").filter(part=>part&&part!=="."&&part!==".."&&!part.includes(":"));
          const filename=parts.pop()||("track-"+done+".mid");
          const folder=parts.length?parts.join("/"):"00. Other";
          zip.file(folder+"/"+filename,await response.arrayBuffer());
        }catch(error){failed.push(track.title+" ("+error.message+")");}
        done++;button.textContent="ЗАГРУЗКА "+done+"/"+state.tracks.length;
      }));
    }
    const files=Object.keys(zip.files).length;if(!files)throw new Error("Не удалось загрузить ни одного MIDI-файла");
    const blob=await zip.generateAsync({type:"blob",compression:"DEFLATE",compressionOptions:{level:6}},meta=>{button.textContent="АРХИВ "+Math.round(meta.percent)+"%";});
    const url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download="Universum-Collection.zip";document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    toast(failed.length?"АРХИВ ГОТОВ · ПРОПУЩЕНО: "+failed.length:"КОЛЛЕКЦИЯ УПАКОВАНА · "+files+" ФАЙЛОВ");
    if(failed.length)console.warn("Universum ZIP skipped files:",failed);
  }catch(error){console.error(error);toast("ОШИБКА АРХИВА: "+error.message);}
  finally{button.disabled=false;button.textContent=original;}
}
$("downloadCollection").addEventListener("click",downloadCollection);
 
// Extremely rare, local-only horror anomaly. No audio, network calls or real library mutations.
const horrorStyle=document.createElement("style");
horrorStyle.textContent="#horror-anomaly{position:fixed;inset:0;z-index:9998;display:grid;place-items:center;background:#050507;opacity:0;pointer-events:none;transition:opacity .22s ease}"+
"#horror-anomaly.active{opacity:.94}"+
"#horror-anomaly span{color:#d9d6d2;font:clamp(15px,2vw,25px) 'Courier New',monospace;letter-spacing:.18em;text-align:center;padding:24px;animation:horror-flicker .16s steps(2,end) infinite;text-shadow:2px 0 #8b172b,-2px 0 #263c69}"+
"body.horror-distortion #coverArt,body.horror-distortion #stageCoverArt{filter:contrast(1.8) grayscale(1) invert(.08);transform:translateX(2px)}"+
"body.horror-distortion #playerTitle,body.horror-distortion #stageTitle{letter-spacing:.08em}"+
"@keyframes horror-flicker{0%,100%{opacity:1;transform:translateX(0)}35%{opacity:.72;transform:translateX(-1px)}70%{opacity:.9;transform:translateX(1px)}}";
document.head.appendChild(horrorStyle);
const horrorOverlay=document.createElement("div");
horrorOverlay.id="horror-anomaly";
horrorOverlay.setAttribute("aria-hidden","true");
horrorOverlay.innerHTML="<span></span>";
document.body.appendChild(horrorOverlay);
const horrorText=horrorOverlay.querySelector("span");
const HORROR_COOLDOWN=60*24*60*60*1000;
const HORROR_CHANCE=.0008; // 1 in 1,250 eligible browser sessions
let horrorTimers=[];
let horrorOriginalTitles=null;
function clearHorrorTimers(){horrorTimers.forEach(clearTimeout);horrorTimers=[];}
function resetHorrorVisuals(){
  clearHorrorTimers();
  document.body.classList.remove("horror-distortion");
  horrorOverlay.classList.remove("active");
  horrorOverlay.setAttribute("aria-hidden","true");
  if(horrorOriginalTitles){
    if($("playerTitle")?.textContent==="Я ВСЁ ЕЩЁ ЗДЕСЬ")$("playerTitle").textContent=horrorOriginalTitles.player;
    if($("stageTitle")?.textContent==="Я ВСЁ ЕЩЁ ЗДЕСЬ")$("stageTitle").textContent=horrorOriginalTitles.stage;
    horrorOriginalTitles=null;
  }
}
function triggerHorror(){
  resetHorrorVisuals();
  horrorOriginalTitles={player:$("playerTitle")?.textContent||"",stage:$("stageTitle")?.textContent||""};
  try{localStorage.setItem("universum-horror-last",String(Date.now()));}catch{}
  document.body.classList.add("horror-distortion");
  horrorText.textContent="ТЫ ОПЯТЬ ОСТАВИЛА МЕНЯ ОДНУ";
  horrorOverlay.classList.add("active");
  horrorOverlay.setAttribute("aria-hidden","false");
  horrorTimers.push(setTimeout(()=>{
    horrorOverlay.classList.remove("active");
    if($("playerTitle"))$("playerTitle").textContent="Я ВСЁ ЕЩЁ ЗДЕСЬ";
    if($("stageTitle"))$("stageTitle").textContent="Я ВСЁ ЕЩЁ ЗДЕСЬ";
  },2100));
  horrorTimers.push(setTimeout(resetHorrorVisuals,6900));
  return "Аномалия вызвана.";
}
function resetHorror(){
  resetHorrorVisuals();
  try{localStorage.removeItem("universum-horror-last");sessionStorage.removeItem("universum-horror-checked");}catch{}
  return "Состояние аномалии сброшено.";
}
window.universumHorror=Object.freeze({trigger:triggerHorror,reset:resetHorror});
try{
  if(!sessionStorage.getItem("universum-horror-checked")){
    sessionStorage.setItem("universum-horror-checked","1");
    const last=Number(localStorage.getItem("universum-horror-last")||0);
    if(Date.now()-last>HORROR_COOLDOWN&&Math.random()<HORROR_CHANCE){
      const delay=45000+Math.random()*105000;
      horrorTimers.push(setTimeout(triggerHorror,delay));
    }
  }
}catch{}

function boot() {
  const started=performance.now(),duration=2600;
  function tick(now) {
    const progress=Math.min(100,(now-started)/duration*100);
    $("bootProgress").style.width=progress+"%";
    if(progress<100)requestAnimationFrame(tick);
    else {
      $("bootStatus").textContent="ПРИВЕТ, СТРАННИК.";
      setTimeout(()=>{
        $("boot").classList.add("melting");
        setTimeout(()=>{
          $("boot").classList.add("done");
          $("app").classList.add("ready");
          $("app").setAttribute("aria-hidden","false");
          void loadLibrary();drawVisualizer();drawPlayerVisualizer();
        },900);
      },650);
    }
  }
  requestAnimationFrame(tick);
}
state.timer=setInterval(updateClock,120);
boot();
