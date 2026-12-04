import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {BOOKMARKLET_URL} from './mobile-bookmarklet-data.js';

const source=(await readFile(new URL('./mobile-bookmark-setup.js',import.meta.url),'utf8')).replace(/^import[^\n]+\n/,'');
function fixture(writeText){
 const elements=new Map(['copy-bookmark','bookmark-code','copy-status','manual-copy'].map(id=>[id,{
  value:'',textContent:'',disabled:true,open:false,
  addEventListener(type,fn){this[type]=fn;},focus(){this.focused=true;},select(){this.selected=true;},setSelectionRange(start,end){this.range=[start,end];}
 }]));
 vm.runInNewContext(source,{BOOKMARKLET_URL,document:{getElementById:id=>elements.get(id)},navigator:{clipboard:writeText?{writeText}:undefined}});
 return {button:elements.get('copy-bookmark'),code:elements.get('bookmark-code'),status:elements.get('copy-status'),manual:elements.get('manual-copy')};
}

test('copied mobile bookmark preserves the exact executable program without literal Markdown markers',async()=>{
 let copied;const f=fixture(async value=>{copied=value;});
 assert.equal(f.button.disabled,false);
 await f.button.click();
 assert.equal(copied,f.code.value);assert.ok(copied.startsWith('javascript:'));
 assert.doesNotMatch(copied,/[_*]/);
 assert.equal(decodeURIComponent(copied),decodeURIComponent(BOOKMARKLET_URL));
 assert.doesNotThrow(()=>new vm.Script(decodeURIComponent(copied.slice(11))));
 assert.ok(copied.includes('%5F'));
 assert.match(f.status.textContent,/已複製完整/);
});

test('clipboard success is not announced until the actual write finishes',async()=>{
 let resolve;const f=fixture(()=>new Promise(done=>{resolve=done;}));
 const pending=f.button.click();assert.equal(f.button.disabled,true);assert.doesNotMatch(f.status.textContent,/已複製/);
 resolve();await pending;assert.equal(f.button.disabled,false);assert.match(f.status.textContent,/已複製/);
});

for(const write of [undefined,async()=>{throw Error('denied');}])test('manual copy fallback exposes the same intact encoded bookmark without a false success',async()=>{
 const f=fixture(write);await f.button.click();
 assert.equal(f.manual.open,true);assert.equal(f.code.focused,true);assert.deepEqual(f.code.range,[0,f.code.value.length]);
 assert.doesNotMatch(f.status.textContent,/已複製/);assert.doesNotMatch(f.code.value,/[_*]/);
 assert.equal(decodeURIComponent(f.code.value),decodeURIComponent(BOOKMARKLET_URL));
 assert.equal(f.button.disabled,false);
});
