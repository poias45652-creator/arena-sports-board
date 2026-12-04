import {BOOKMARKLET_URL} from './mobile-bookmarklet-data.js';

// Keep Markdown-significant characters percent-encoded through copy/paste.
// This changes only the URL representation, never the decoded program.
const copyUrl=typeof BOOKMARKLET_URL==='string'?BOOKMARKLET_URL.replace(/_/g,'%5F').replace(/\*/g,'%2A'):'';
const button=document.getElementById('copy-bookmark');
const code=document.getElementById('bookmark-code');
const status=document.getElementById('copy-status');
const manual=document.getElementById('manual-copy');
if(button&&code&&status&&manual&&copyUrl.startsWith('javascript:')){
 code.value=copyUrl;
 button.disabled=false;
 button.addEventListener('click',async()=>{
  button.disabled=true;
  try{
   if(!navigator.clipboard?.writeText)throw Error('manual_copy');
   await navigator.clipboard.writeText(copyUrl);
   status.textContent='已複製完整程式碼。請到 Safari 書籤編輯，把原本網址全部換成這段內容。';
  }catch{
   manual.open=true;code.focus();code.select();code.setSelectionRange(0,code.value.length);
   status.textContent='請長按下方程式碼，選「全選」→「複製」。';
  }finally{button.disabled=false;}
 });
}
