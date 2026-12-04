import {BOOKMARKLET_URL} from './bookmarklet-data.js';

const button=document.getElementById('copy-bookmark');
const code=document.getElementById('bookmark-code');
const status=document.getElementById('copy-status');
const manual=document.getElementById('manual-copy');
if(button&&code&&status&&manual&&typeof BOOKMARKLET_URL==='string'&&BOOKMARKLET_URL.startsWith('javascript:')){
 code.value=BOOKMARKLET_URL;
 button.disabled=false;
 button.addEventListener('click',async()=>{
  button.disabled=true;
  try{
   if(!navigator.clipboard?.writeText)throw Error('manual_copy');
   await navigator.clipboard.writeText(BOOKMARKLET_URL);
   status.textContent='已複製。請到 Safari 書籤編輯，把網址換成這段程式碼。';
  }catch{
   manual.open=true;code.focus();code.select();code.setSelectionRange(0,code.value.length);
   status.textContent='請長按下方程式碼，選「全選」→「複製」。';
  }finally{button.disabled=false;}
 });
}
