/* Home Hisab runtime loader. Application source is gzip-compressed in app.js.gz.b64. */
(async()=>{
 try{
  const response=await fetch('app.js.gz.b64?v=20261223final2');
  if(!response.ok) throw new Error('App code download failed: '+response.status);
  const encoded=(await response.text()).trim();
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  if(!('DecompressionStream' in window)) throw new Error('इस browser में gzip decompression उपलब्ध नहीं है।');
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const source=await new Response(stream).text();
  const script=document.createElement('script');script.textContent=source;document.body.appendChild(script);
 }catch(error){const box=document.querySelector('#authMsg');if(box)box.textContent='Home Hisab लोड नहीं हुआ: '+error.message;console.error(error);}
})();
