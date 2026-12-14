'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {isChatImage}=require('../server/chat-image');
const {Room}=require('../server/room');
// A small browser-decodable WebP fixture; attachments never become HTML or remote URLs.
const image='data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
function fixture(t){
 const room=new Room({config:{adminKey:'host',roomKey:'guestsecretkey1234',room:{requireApproval:false}},library:{list:()=>({items:[]})}});t.after(()=>room.shutdown());
 const messages=[],client={id:'author01',name:'Author',role:'guest',admitted:true,perms:{chat:true},ws:{readyState:1,send:raw=>messages.push(JSON.parse(raw))}};
 room.clients.set(client.id,client);return{room,client,messages};
}
test('valid pasted WebP images pass chat validation and retain their complete content',t=>{
 const f=fixture(t);assert.equal(isChatImage(image),true);f.room.onMessage(f.client,{type:'chat',text:image});assert.equal(f.room.chat[0].text,image);assert.equal(f.messages[0].message.text,image);
 const scope=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js/emoji-picker.js'),'utf8'),scope);
 assert.match(scope.WpEmoji.chatHtml(image),/alt="Shared image"/);assert.match(scope.WpEmoji.chatHtml(image),/src="data:image\/webp;base64,/);
});
test('pasted images obey admission and chat permissions',t=>{
 const f=fixture(t);f.client.admitted=false;f.room.onMessage(f.client,{type:'chat',text:image});assert.equal(f.room.chat.length,0);
 f.client.admitted=true;f.client.perms.chat=false;f.room.onMessage(f.client,{type:'chat',text:image});assert.equal(f.room.chat.length,0);assert.equal(f.messages[0].perm,'chat');
});
test('oversized or fake image data, SVG and HTML data cannot enter chat',t=>{
 const f=fixture(t);for(const text of ['data:text/html;base64,PHNjcmlwdD4=','data:image/svg+xml;base64,PHN2Zz4=','data:image/webp;base64,YWJj',image+'A'.repeat(56000)]){assert.equal(isChatImage(text),false);f.room.onMessage(f.client,{type:'chat',text});}
 assert.equal(f.room.chat.length,0);
});
test('image history stays bounded in memory',t=>{
 const f=fixture(t);for(let i=0;i<200;i++)f.room.pushChat({text:'x'.repeat(55000)});
 assert.ok(f.room.chat.reduce((total,m)=>total+m.text.length,0)<=512*1024);
 assert.equal(fs.readFileSync(path.join(__dirname,'../public/js/emoji-picker.js'),'utf8'),fs.readFileSync(path.join(__dirname,'../extension/emoji-picker.js'),'utf8'));
});
