'use strict';
(() => {
 const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
 const pages=['accueil','maison','berceau','securite','assistant','famille','parametres'];
 const get=k=>{try{return localStorage.getItem('marhav_'+k)||''}catch{return ''}};
 const set=(k,v)=>{try{localStorage.setItem('marhav_'+k,v)}catch{}};
 let voiceMode=false,recognition=null,speaking=false,listening=false,installPrompt=null;
 function showPage(p){if(!pages.includes(p))p='accueil';$$('.page').forEach(x=>x.classList.toggle('active-page',x.id==='page-'+p));$$('[data-page]').forEach(x=>x.classList.toggle('active',x.dataset.page===p));$('#sidebar')?.classList.remove('open');if(p==='parametres')loadSettings();window.scrollTo(0,0);}
 document.addEventListener('click',e=>{const a=e.target.closest('[data-page]');if(a){e.preventDefault();history.replaceState(null,'','#'+a.dataset.page);showPage(a.dataset.page);return;}const b=e.target.closest('[data-command]');if(b)commandDevice(b.dataset.command);});
 window.addEventListener('hashchange',()=>showPage(location.hash.slice(1)));
 $('#menuToggle')?.addEventListener('click',()=>$('#sidebar')?.classList.toggle('open'));
 function loadSettings(){if($('#groqKey'))$('#groqKey').value=get('groq_key');if($('#deviceUrl'))$('#deviceUrl').value=get('device_url');const m=get('groq_model')||'openai/gpt-oss-20b';if($('#modelSelect')&&!$('#modelSelect').querySelector('option[value="'+CSS.escape(m)+'"]')){const o=document.createElement('option');o.value=m;o.textContent=m;$('#modelSelect').append(o);}if($('#modelSelect'))$('#modelSelect').value=m;}
 $('#saveGroq')?.addEventListener('click',()=>{const k=$('#groqKey').value.trim();if(k&&!k.startsWith('gsk_')){$('#groqStatus').textContent='Clé invalide.';return;}set('groq_key',k);set('groq_model',$('#modelSelect').value);$('#groqStatus').textContent='Enregistrement effectué sur cet appareil.';});
 $('#loadModels')?.addEventListener('click',async()=>{const k=$('#groqKey').value.trim();if(!k){$('#groqStatus').textContent='Saisissez la clé du service IA.';return;}try{const r=await fetch('https://api.groq.com/openai/v1/models',{headers:{Authorization:'Bearer '+k}}),d=await r.json();if(!r.ok)throw Error('Erreur '+r.status);const s=$('#modelSelect');s.innerHTML='';(d.data||[]).forEach(m=>{const o=document.createElement('option');o.value=m.id;o.textContent=m.id;s.append(o);});$('#groqStatus').textContent='Modèles chargés.';}catch(e){$('#groqStatus').textContent='Service indisponible : '+e.message;}});
 $('#saveDevice')?.addEventListener('click',()=>{const v=$('#deviceUrl').value.trim().replace(/\/+$/,'');set('device_url',v);$('#deviceStatus').textContent=v?'Adresse enregistrée.':'Adresse effacée.';checkController();});
 async function commandDevice(command){const url=get('device_url'),f=$('#deviceFeedback');if(!url){if(f)f.textContent='Contrôleur non connecté : commande non envoyée.';return false;}if(f)f.textContent='Envoi de la commande…';try{const r=await fetch(url+'/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command})});if(!r.ok)throw Error();if(f)f.textContent='Commande confirmée par le contrôleur.';return true;}catch{if(f)f.textContent='Échec : contrôleur inaccessible.';return false;}}
 async function checkController(){const u=get('device_url'),s=$('#connectionStatus');if(!u){if(s)s.textContent='Non connecté';return;}try{const r=await fetch(u+'/api/status',{cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();if(s)s.textContent='Connecté';renderStatus(d);}catch{if(s)s.textContent='Contrôleur inaccessible';$$('[data-sensor]').forEach(x=>x.textContent='Non reçu');}}
 function renderStatus(d){const vals={movement:d.movement,gas:d.gas,smoke:d.smoke,temperature:d.temperature,cribMovement:d.cribMovement,cribSound:d.cribSound};Object.entries(vals).forEach(([k,v])=>{if(v!==undefined)$$('[data-sensor="'+k+'"]').forEach(x=>x.textContent=String(v));});if(Array.isArray(d.alerts)){['#securityAlerts','#recentAlerts'].forEach(sel=>{const box=$(sel);if(!box)return;box.innerHTML='';d.alerts.slice(-8).reverse().forEach(a=>{const p=document.createElement('p');p.className='empty';p.textContent=typeof a==='string'?a:(a.message||'Alerte reçue');box.append(p);});if(!d.alerts.length)box.textContent='Aucune alerte reçue.';});}}
 async function askAI(q){const k=get('groq_key');if(!k)throw Error('Configurez le service IA dans les paramètres.');const r=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+k},body:JSON.stringify({model:get('groq_model')||'openai/gpt-oss-20b',messages:[{role:'system',content:'Tu es MARHAV IA, assistant vocal familial. Tu réponds toujours en français naturel, clair et fluide. Quand on te demande tes compétences, présente-les en liste simple : conversation et réponses aux questions, explication et apprentissage, aide à organiser les tâches et rappels si cette fonction est disponible, conseils d’usage de la maison, interprétation des mesures réellement reçues des capteurs, et commandes de lampes ou ventilateur uniquement si le contrôleur confirme leur exécution. Distingue toujours ce que tu peux faire maintenant, ce qui nécessite un appareil connecté et ce qui n’est pas encore disponible. N’invente jamais de fonction, de capteur, de caméra, de notification ou d’action. Si un équipement n’est pas connecté, dis-le franchement. Parle avec des phrases courtes, sans répétitions, sans mots de remplissage, sans anglicismes inutiles et sans commencer systématiquement par le prénom de la personne. Pour une demande de liste, donne une liste structurée puis propose brièvement ce que tu peux faire. Ne prétends jamais voir les capteurs ni avoir activé un appareil sans confirmation du contrôleur.'},{role:'user',content:q}],max_tokens:450,temperature:.5})});const d=await r.json();if(!r.ok)throw Error(d.error?.message||'Le service IA ne répond pas.');return d.choices?.[0]?.message?.content||'Je n’ai pas reçu de réponse.';}
 function addMessage(t,role){const box=$('#chatMessages');if(!box)return null;const n=document.createElement('div');n.className='message '+role;n.textContent=t;box.append(n);box.scrollTop=box.scrollHeight;return n;}
 function commandFromText(t){const q=t.toLowerCase();if(q.includes('allume')&&q.includes('lumi'))return'light_on';if((q.includes('éteins')||q.includes('eteins'))&&q.includes('lumi'))return'light_off';if(q.includes('allume')&&q.includes('ventilateur'))return'fan_on';if((q.includes('arrête')||q.includes('arrete'))&&q.includes('ventilateur'))return'fan_off';return null;}
 function isSkillsQuestion(q){return /\\b(comp[eé]tences?|sais[- ]tu faire|que peux[- ]tu faire|quelles sont tes capacit[eé]s|tes fonctionnalit[eé]s|pr[eé]sente[- ]toi|comment peux[- ]tu m'aider|comment peux[- ]tu nous aider|tes possibilit[eé]s|tes limites)\\b/i.test(q);}
 function skillsAnswer(){return "Je suis MARHAV IA, votre assistant familial. Voici ce que je peux faire actuellement :\\n\\n1. Répondre à vos questions et discuter avec vous en français, à l’écrit ou à la voix.\\n2. Expliquer des sujets et vous aider à apprendre.\\n3. Envoyer des commandes aux lampes et au ventilateur, si le contrôleur de la maison est configuré et répond.\\n4. Lire les informations de température, de mouvement, de gaz et de fumée, uniquement si les capteurs correspondants transmettent leurs mesures.\\n5. Afficher les alertes réellement reçues du contrôleur.\\n\\nJe ne peux pas encore garantir la surveillance du berceau, l’image de la caméra, les rappels automatiques ni les notifications sur les téléphones tant que ces fonctions ne sont pas raccordées et configurées. Je vous dirai toujours clairement ce qui fonctionne et ce qui ne fonctionne pas.";}
 async function send(q,byVoice){addMessage(q,'user');if(isSkillsQuestion(q)){const answer=skillsAnswer();addMessage(answer,'assistant');if(byVoice)say(answer);return;}const c=commandFromText(q);if(c){const ok=await commandDevice(c);if(!ok)addMessage('Je ne peux pas confirmer cette commande : le contrôleur ne répond pas.','assistant');}const wait=addMessage('Je prépare ma réponse…','assistant');try{const answer=await askAI(q);if(wait)wait.textContent=answer;if(byVoice)say(answer);}catch(e){if(wait)wait.textContent=e.message;if(byVoice&&voiceMode)setTimeout(startListening,1000);}}
 function cleanSpeechText(value){
    let text=String(value||'');
    text=text.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1');
    text=text.replace(/^\s{0,3}#{1,6}\s*/gm,'');
    text=text.replace(/^\s*[-*+•]+\s*/gm,'');
    text=text.replace(/^\s*\d+[.)]\s*/gm,'');
    text=text.replace(/[*_~]/g,'');
    return text.replace(/\s+/g,' ').trim();
  }
  function say(t){if(!voiceMode||!window.speechSynthesis){startListening();return;}speechSynthesis.cancel();const spoken=cleanSpeechText(t);if(!spoken){if(voiceMode)startListening();return;}const u=new SpeechSynthesisUtterance(spoken);u.lang='fr-FR';speaking=true;u.onend=()=>{speaking=false;if(voiceMode)setTimeout(startListening,350);};u.onerror=()=>{speaking=false;if(voiceMode)startListening();};speechSynthesis.speak(u);}
  function startListening(){const API=window.SpeechRecognition||window.webkitSpeechRecognition;if(!API){voiceMode=false;alert('La reconnaissance vocale n’est pas disponible. Utilisez Chrome et autorisez le microphone.');return;}if(listening||speaking||!voiceMode)return;try{recognition=new API();recognition.lang='fr-FR';recognition.interimResults=false;listening=true;$('#voiceStatus').textContent='Je vous écoute…';recognition.onresult=e=>{listening=false;const q=e.results[0][0].transcript.trim();if(q){showPage('assistant');send(q,true);}};recognition.onerror=()=>{listening=false;$('#voiceStatus').textContent='Microphone indisponible.';voiceMode=false;};recognition.onend=()=>{listening=false;};recognition.start();}catch{listening=false;}}
 function toggleVoice(){if(voiceMode){voiceMode=false;try{recognition?.stop();speechSynthesis.cancel();}catch{}$('#voiceStatus').textContent='Discussion arrêtée';$('#voiceStart').textContent='Démarrer la discussion vocale';return;}voiceMode=true;showPage('assistant');$('#voiceStart').textContent='Arrêter la discussion vocale';startListening();}
 ['#micMain','#voiceStart','#chatMic'].forEach(s=>$(s)?.addEventListener('click',toggleVoice));
 $('#chatForm')?.addEventListener('submit',e=>{e.preventDefault();const i=$('#chatInput'),q=i.value.trim();if(q){i.value='';send(q,false);}});
 $('#connectionBtn')?.addEventListener('click',()=>showPage('parametres'));
 const fullscreenButton=$('#fullscreenBtn');
 async function toggleFullscreen(){
   try{
     if(document.fullscreenElement||document.webkitFullscreenElement){
       if(document.exitFullscreen) await document.exitFullscreen();
       else if(document.webkitExitFullscreen) document.webkitExitFullscreen();
     }else{
       const target=document.documentElement;
       if(target.requestFullscreen) await target.requestFullscreen();
       else if(target.webkitRequestFullscreen) target.webkitRequestFullscreen();
       else { toast('Le plein écran n’est pas pris en charge par ce navigateur.'); return; }
     }
   }catch(error){toast('Le navigateur a refusé le plein écran. Essayez depuis le menu du navigateur.');}
 }
 function updateFullscreenButton(){
   const active=!!(document.fullscreenElement||document.webkitFullscreenElement);
   document.body.classList.toggle('is-fullscreen',active);
   if(fullscreenButton){
     fullscreenButton.setAttribute('aria-label',active?'Quitter le plein écran':'Passer en plein écran');
     fullscreenButton.title=active?'Quitter le plein écran':'Passer en plein écran';
   }
 }
 fullscreenButton?.addEventListener('click',toggleFullscreen);
 document.addEventListener('fullscreenchange',updateFullscreenButton);
 document.addEventListener('webkitfullscreenchange',updateFullscreenButton);
 $('#shareApp')?.addEventListener('click',async()=>{try{if(navigator.share)await navigator.share({title:'MARHAV IA',url:location.href});else await navigator.clipboard.writeText(location.href);}catch{}});
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;});
 $('#installApp')?.addEventListener('click',async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;});
 showPage(pages.includes(location.hash.slice(1))?location.hash.slice(1):'accueil');checkController();setInterval(checkController,5000);
 if('serviceWorker'in navigator&&location.protocol.startsWith('http'))window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
 window.MARHAV={showPage,commandDevice};
})();