/* Home Hisab runtime loader — load as an external script to avoid inline-script CSP blocking. */
(()=>{
 const script=document.createElement('script');
 script.src='app.runtime.js?v=20261228yasarexpensepermissions1';
 script.async=false;
 script.onerror=()=>{
  const box=document.querySelector('#authMsg');
  if(box)box.textContent='Home Hisab का लॉगिन कोड लोड नहीं हुआ। नेटवर्क या सर्वर की समस्या है। पेज दोबारा खोलें।';
  console.error('Home Hisab runtime script failed to load');
 };
 document.body.appendChild(script);
})();
