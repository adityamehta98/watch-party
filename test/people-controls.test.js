'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
function fixture() {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/ui/social.js'), 'utf8');
  const nodes = { '#peopleList': {}, '#peopleHostControls': {}, '#peoplePanel': {} }, listeners = {}, messages = [];
  nodes['#peoplePanel'].addEventListener = (type, fn) => { listeners[type] = fn; };
  const state = { people: [{id:'host001',name:'Dudu',role:'host',admitted:true,media:{cam:true}},
    {id:'guest01',name:'Baby Chikki',role:'guest',admitted:true,media:{cam:true},perms:{playback:true,chat:true,react:true,camera:true}}], settings:{}, peers:new Map() };
  const context = vm.createContext({ S:state, clientId:'host001', isHost:true, $:selector=>nodes[selector], conn:{send:m=>messages.push(m)},
    renderBadges(){}, avatar:name=>`<b>${name}</b>`, esc:s=>String(s), icon:k=>`<i>${k}</i>`, kindOf:()=>'', renderPeopleDrift(){}, setHtml:(el,html)=>{el.html=html;} });
  vm.runInContext(source.slice(source.indexOf('function renderPeople()'),source.indexOf('function renderPeopleDrift()')),context);
  vm.runInContext(source.slice(source.indexOf("$('#peoplePanel').addEventListener('click'"),source.indexOf('const canPip')),context);
  return { context, nodes, listeners, state, messages };
}
test('People rows stay plain while all host actions live in one separate controls section',()=>{
  const f=fixture(); f.context.renderPeople();
  const list=f.nodes['#peopleList'].html, content=f.nodes['#peopleHostControls'].html;
  assert.match(list,/>Here now · 2</); assert.match(list,/Dudu \(you\)/); assert.match(list,/Baby Chikki/);
  assert.doesNotMatch(list,/<button|<input|<details/);
  for(const key of ['playback','chat','react','camera']) assert.match(content,new RegExp(`data-perm="${key}"`));
  for(const key of ['kick="guest01"','lock','rename','invite']) assert.match(content,new RegExp(`data-${key}`));
  const page=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
  const panel=page.slice(page.indexOf('id="peoplePanel"'),page.indexOf('<section class="panel" data-panel="observatory"'));
  assert.equal((panel.match(/<details/g)||[]).length,1);
  assert.match(panel,/<details class="people-controls host-only" id="peopleControls">/);
  const shared=panel.slice(panel.indexOf('<details'));
  assert.match(shared,/id="startServer"/);assert.match(shared,/id="stopServer"/);assert.match(shared,/id="peopleHostControls"/);
});
test('room updates update named controls and guests do not receive host controls',()=>{
  const f=fixture();f.state.people[1].name='Renamed';f.context.renderPeople();
  assert.match(f.nodes['#peopleHostControls'].html,/Renamed/);
  f.context.isHost=false;f.context.clientId='guest01';f.state.perms={playback:true,chat:true,camera:true};f.context.renderPeople();
  assert.equal(f.nodes['#peopleHostControls'].html,'');assert.match(f.nodes['#peopleList'].html,/data-rename/);
});
test('actions inside the common section still route to room permissions and settings',()=>{
  const f=fixture();
  f.listeners.change({target:{matches:s=>s==='[data-perm]',dataset:{client:'guest01',perm:'camera'},checked:false}});
  f.listeners.click({target:{matches:s=>s==='[data-lock]',dataset:{}}});
  assert.equal(f.messages[0].type,'set-perm');assert.equal(f.messages[0].clientId,'guest01');assert.equal(f.messages[0].value,false);
  assert.equal(f.messages[1].type,'settings');assert.equal(f.messages[1].settings.locked,true);
});
