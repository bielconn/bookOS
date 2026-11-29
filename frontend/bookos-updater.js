/* BookOS in-app updater (Electron) */
(function(){
 const invoke = window.universalInvoke || window.bookOSApi?.invoke;
 const listen = window.universalListen;
 if(typeof invoke !== "function") return;

 function init(){
  if(document.getElementById("bookos-update-check")) return;
  const st=document.createElement("style");
  st.textContent="#bookos-update-check{position:fixed;right:18px;top:53px;z-index:4200;background:#1a3044;color:#e5efff;border:1px solid #527cab;border-radius:7px;padding:7px 11px;cursor:pointer;font:12px system-ui}#bookos-update-panel{position:fixed;right:18px;bottom:70px;z-index:50000;width:min(370px,calc(100vw - 36px));background:#142436;color:#f1f5f9;border:1px solid #39536a;border-radius:11px;padding:17px;box-shadow:0 10px 35px #0006;font:13px system-ui}#bookos-update-panel[hidden]{display:none}#bookos-update-panel p{line-height:1.5;white-space:pre-wrap;color:#cbd5e1}#bookos-update-panel button{padding:9px 12px;background:#2563eb;color:white;border:0;border-radius:7px;cursor:pointer;margin:5px 7px 0 0}#bookos-update-panel button:disabled{opacity:.55}#bookos-update-progress{width:100%;height:9px;margin:10px 0}#bookos-update-status{font-size:12px;color:#93c5fd}";
  document.head.append(st);

  const b=document.createElement("button");
  b.id="bookos-update-check";
  b.textContent="↻ Atualizações";
  b.onclick=()=>check(false);
  document.body.append(b);

  const p=document.createElement("section");
  p.id="bookos-update-panel";
  p.hidden=true;
  p.innerHTML='<strong>Atualizações do BookOS</strong><p></p><progress id="bookos-update-progress" max="100" value="0" hidden></progress><div id="bookos-update-status"></div><button id="bookos-update-install">Baixar e instalar atualização</button><button id="bookos-update-close">Fechar</button>';
  document.body.append(p);

  const action=p.querySelector("#bookos-update-install"),progress=p.querySelector("progress"),status=p.querySelector("#bookos-update-status");
  p.querySelector("#bookos-update-close").onclick=()=>p.hidden=true;

  action.onclick=async()=>{
    action.disabled=true;
    progress.hidden=false;
    progress.value=0;
    status.textContent="Preparando download...";
    let un;
    try {
      if(typeof listen==="function") {
        un = listen("bookos-update-progress", d => {
          const payload = d.payload || d || {};
          progress.value = payload.percent || 0;
          status.textContent = payload.total ? (payload.percent + "% — " + (payload.downloaded/1048576).toFixed(1) + " / " + (payload.total/1048576).toFixed(1) + " MB") : "Baixando...";
        });
      }
      const file = await invoke("download_bookos_update");
      progress.value = 100;
      status.textContent = "Download concluído e verificado. Abrindo instalador...";
      await invoke("install_bookos_update", { installerPath: file });
    } catch(e) {
      p.querySelector("p").textContent = "Falha na atualização: " + e;
      status.textContent = "Nenhuma alteração foi instalada.";
      action.disabled = false;
    } finally {
      if(typeof un === "function") un();
    }
  };

  window.bookosUpdatePanel=p;
  setTimeout(()=>check(true), 5000);
 }

 async function check(silent){
  const p=window.bookosUpdatePanel;
  if(!p)return;
  const a=p.querySelector("#bookos-update-install");
  try {
    const r = await invoke("check_bookos_update");
    if(r.update_available){
      p.querySelector("p").textContent = "Nova versão " + r.version + " disponível (atual: " + r.current_version + "). O download acontece diretamente no BookOS.";
      a.hidden = !r.asset_name;
      p.hidden = false;
    } else if(!silent){
      p.querySelector("p").textContent = "BookOS atualizado. Versão " + r.current_version;
      a.hidden = true;
      p.hidden = false;
    }
  } catch(e){
    if(!silent){
      p.querySelector("p").textContent = "Não foi possível verificar atualizações: " + e;
      a.hidden = true;
      p.hidden = false;
    }
  }
 }

 if(document.readyState==="loading") document.addEventListener("DOMContentLoaded", init, {once:true});
 else init();
})();
