'use strict';
(() => {
  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  const pages = ['accueil','maison','berceau','securite','assistant','famille','parametres'];
  const store = {
    get(k,d=''){ try{return localStorage.getItem('marhav_'+k) ?? d}catch{return d} },
    set(k,v){ try{localStorage.setItem('marhav_'+k,v)}catch{} }
  };
  let toastTimer, installPrompt;
  function toast(message){
    const el=$('#toast'); if(!el)return;
    el.textContent=message;el.classList.add('show');
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),3200);
  }
  function showPage(page){
    if(!pages.includes(page))page='accueil';
    $$('.page').forEach(el=>el.classList.toggle('active-page',el.id==='page-'+page));
    $$('[data-page]').forEach(el=>{
      const active=el.dataset.page===page;
      el.classList.toggle('active',active);
      if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
    });
    if(page==='parametres')loadSettings();
    $('#sidebar')?.classList.remove('open');
    window.scrollTo({top:0,behavior:'smooth'});
  }
  document.addEventListener('click',e=>{
    const link=e.target.closest('[data-page]');
    if(link){e.preventDefault();const page=link.dataset.page;history.replaceState(null,'','#'+page);showPage(page);return;}
    const command=e.target.closest('[data-command]');
    if(command){e.preventDefault();commandDevice(command.dataset.command);return;}
  });
  $('#menuToggle')?.addEventListener('click',()=>$('#sidebar')?.classList.toggle('open'));
  document.addEventListener('click',e=>{
    const sidebar=$('#sidebar');
    if(sidebar?.classList.contains('open')&&!sidebar.contains(e.target)&&!e.target.closest('#menuToggle'))sidebar.classList.remove('open');
  });
  function loadSettings(){
    if($('#groqKey'))$('#groqKey').value=store.get('groq_key');
    if($('#deviceUrl'))$('#deviceUrl').value=store.get('device_url');
    const model=store.get('groq_model','openai/gpt-oss-20b');
    if($('#modelSelect')&&!$('#modelSelect').querySelector('option[value="'+CSS.escape(model)+'"]')){
      const opt=document.createElement('option');opt.value=model;opt.textContent=model;$('#modelSelect').append(opt);
    }
    if($('#modelSelect'))$('#modelSelect').value=model;
  }
  $('#saveGroq')?.addEventListener('click',()=>{
    const key=$('#groqKey').value.trim();
    if(key&&!key.startsWith('gsk_')){$('#groqStatus').textContent='Vérifie la clé : elle doit commencer par gsk_. Ne la partage pas.';return;}
    store.set('groq_key',key);store.set('groq_model',$('#modelSelect').value);
    $('#groqStatus').textContent=key?'Clé enregistrée sur ce téléphone.':'Clé supprimée de ce téléphone.';
    toast(key?'Clé enregistrée.':'Clé effacée.');
  });
  $('#loadModels')?.addEventListener('click',async()=>{
    const key=$('#groqKey').value.trim();if(!key){$('#groqStatus').textContent='Colle d’abord ta clé API.';return;}
    const btn=$('#loadModels');btn.disabled=true;$('#groqStatus').textContent='Chargement des modèles disponibles…';
    try{
      const r=await fetch('https://api.groq.com/openai/v1/models',{headers:{Authorization:'Bearer '+key}});
      const data=await r.json();if(!r.ok)throw Error(data.error?.message||'Erreur '+r.status);
      const select=$('#modelSelect'),previous=select.value;select.innerHTML='';
      (data.data||[]).filter(m=>m.id).sort((a,b)=>a.id.localeCompare(b.id)).forEach(m=>{
        const opt=document.createElement('option');opt.value=m.id;opt.textContent=m.id;select.append(opt);
      });
      if(!select.options.length)throw Error('Aucun modèle disponible pour cette clé.');
      select.value=[...select.options].some(o=>o.value===previous)?previous:select.options[0].value;
      $('#groqStatus').textContent='Modèles chargés. Choisis-en un puis enregistre la clé.';
    }catch(err){$('#groqStatus').textContent='Impossible de charger les modèles : '+err.message;}
    finally{btn.disabled=false;}
  });
  $('#saveDevice')?.addEventListener('click',()=>{
    const value=$('#deviceUrl').value.trim().replace(/\/+$/,'');
    if(value&&!/^https?:\/\/[^ ]+/i.test(value)){ $('#deviceStatus').textContent='Adresse invalide. Exemple : http://192.168.1.50';return;}
    store.set('device_url',value);$('#deviceStatus').textContent=value?'Adresse ESP32 enregistrée.':'Adresse supprimée.';
    toast(value?'Adresse ESP32 enregistrée.':'Adresse effacée.');
  });
  async function commandDevice(command){
    const feedback=$('#deviceFeedback');
    const labels={light_on:'Allumage de la lampe',light_off:'Extinction de la lampe',fan_on:'Activation du ventilateur',fan_off:'Arrêt du ventilateur',music:'Commande musique'};
    const url=store.get('device_url');
    if(!url){
      if(feedback)feedback.textContent=(labels[command]||'Commande')+' — aperçu uniquement. Configure l’adresse ESP32 pour agir sur le vrai appareil.';
      toast('Mode aperçu : aucun ESP32 connecté.');return;
    }
    if(feedback)feedback.textContent='Envoi au contrôleur ESP32…';
    try{
      const response=await fetch(url+'/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command})});
      if(!response.ok)throw Error('Réponse HTTP '+response.status);
      if(feedback)feedback.textContent=(labels[command]||'Commande')+' : confirmation reçue du contrôleur.';
      toast('Commande confirmée par l’ESP32.');
    }catch(err){
      if(feedback)feedback.textContent='ESP32 non joignable. Vérifie le Wi-Fi, l’adresse et le programme du contrôleur.';
      toast('Échec de connexion ESP32 : '+err.message);
    }
  }
  async function askGroq(prompt){
    const key=store.get('groq_key');if(!key)throw Error('Ajoute ta clé API Groq dans Paramètres.');
    const model=store.get('groq_model','openai/gpt-oss-20b');
    const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({model,messages:[
        {role:'system',content:'Tu es MARHAV IA, assistant familial pour une maison à Kinshasa. Réponds en français, simplement et brièvement. Tu peux expliquer les fonctions de la maison. Ne prétends jamais avoir activé une lampe, un ventilateur ou un appareil : une commande doit être confirmée par le contrôleur ESP32. Si un détecteur signale un danger, demande aux habitants de suivre les consignes de sécurité et de prévenir un adulte.'},
        {role:'user',content:prompt}
      ],temperature:.6,max_tokens:500})
    });
    const data=await response.json();if(!response.ok)throw Error(data.error?.message||'Erreur Groq '+response.status);
    return data.choices?.[0]?.message?.content||'Je n’ai pas reçu de réponse.';
  }
  function addMessage(text,role){
    const box=$('#chatMessages');if(!box)return null;
    const node=document.createElement('div');node.className='message '+role;node.textContent=text;box.append(node);box.scrollTop=box.scrollHeight;return node;
  }
  function speak(text){
    if(!('speechSynthesis'in window))return;
    window.speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(text);utterance.lang='fr-FR';window.speechSynthesis.speak(utterance);
  }
  function commandFromText(text){
    const q=text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    if(/(allume|active|ouvre).*(lampe|lumiere)/.test(q))return 'light_on';
    if(/(eteins|desactive|coupe).*(lampe|lumiere)/.test(q))return 'light_off';
    if(/(allume|active|demarre).*(ventilateur)/.test(q))return 'fan_on';
    if(/(eteins|arrete|desactive).*(ventilateur)/.test(q))return 'fan_off';
    return null;
  }
  $('#chatForm')?.addEventListener('submit',async e=>{
    e.preventDefault();const input=$('#chatInput'),question=input.value.trim();if(!question)return;
    input.value='';addMessage(question,'user');
    const command=commandFromText(question);
    if(command)await commandDevice(command);
    const pending=addMessage('MARHAV IA réfléchit…','assistant');
    try{const answer=await askGroq(question);if(pending)pending.textContent=answer;speak(answer);}
    catch(err){if(pending)pending.textContent=err.message;}
  });
  function listen(){
    const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!Speech){toast('Micro non pris en charge ici. Essaie Chrome et autorise le microphone.');return;}
    const status=$('#voiceStatus');if(status)status.textContent='Je vous écoute…';
    const recognition=new Speech();recognition.lang='fr-FR';recognition.interimResults=false;
    recognition.onresult=e=>{const spoken=e.results[0][0].transcript;showPage('assistant');$('#chatInput').value=spoken;$('#chatForm').requestSubmit();if(status)status.textContent='Message vocal reçu.';};
    recognition.onerror=()=>{if(status)status.textContent='Micro indisponible. Vérifie son autorisation.';};
    recognition.onend=()=>{if(status&&status.textContent==='Je vous écoute…')status.textContent='Appuie sur le micro pour parler.';};
    try{recognition.start();}catch{toast('Le microphone est déjà utilisé.');}
  }
  ['#micMain','#voiceStart','#chatMic'].forEach(selector=>$(selector)?.addEventListener('click',listen));
  $('#alertBtn')?.addEventListener('click',()=>showPage('securite'));
  $('#connectionBtn')?.addEventListener('click',()=>showPage('parametres'));
  $('#shareApp')?.addEventListener('click',async()=>{
    try{if(navigator.share)await navigator.share({title:'MARHAV IA',text:'Découvre MARHAV IA, notre maison familiale connectée.',url:location.href});
    else{await navigator.clipboard.writeText(location.href);toast('Lien copié.');}}
    catch{toast('Partage indisponible sur ce navigateur.');}
  });
  let cameraOpen=false;
  $$('.camera-photo button').forEach(btn=>btn.addEventListener('click',()=>{
    const photo=$('.camera-photo');if(!photo)return;
    cameraOpen=!cameraOpen;photo.style.height=cameraOpen?'min(65vh,520px)':'175px';
    toast(cameraOpen?'Aperçu agrandi.':'Aperçu réduit.');
  }));
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;});
  $('#installApp')?.addEventListener('click',async()=>{
    if(!installPrompt){toast('Dans Chrome, ouvre le menu ⋮ puis “Installer l’application”.');return;}
    installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;
  });
  const initial=location.hash.slice(1);showPage(pages.includes(initial)?initial:'accueil');
  if('serviceWorker'in navigator&&location.protocol.startsWith('http')){
    window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>toast('Mise à jour hors ligne indisponible.')));
  }
  window.MARHAV={showPage,commandDevice};
})();