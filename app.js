/* Home Hisab runtime loader. */
(async()=>{
 try{
  const response=await fetch('app.runtime.js?v=20261225whatsappmobilefix1');
  if(!response.ok) throw new Error('ऐप कोड डाउनलोड नहीं हुआ (HTTP '+response.status+')');
  const source=await response.text();
  const script=document.createElement('script');script.textContent=source;document.body.appendChild(script);
 }catch(error){const box=document.querySelector('#authMsg');if(box)box.textContent='Home Hisab लोड नहीं हुआ: '+error.message;console.error(error);}
})();
