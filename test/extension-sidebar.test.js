'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '../extension', name), 'utf8');
const source = read('sidebar.js');

test('sidebar playback shortcuts leave Space available to buttons and the People disclosure', () => {
  const actions = [], context = vm.createContext({
    ui: { canControl: true },
    act: action => actions.push(action.op),
    document: { addEventListener: (_, handler) => { context.keydown = handler; } },
  });
  const start = source.indexOf("document.addEventListener('keydown'");
  vm.runInContext(source.slice(start, source.indexOf('\nconnect();', start)), context);

  function press(key, element, extra = {}) {
    let prevented = false;
    context.keydown({
      key, target: { closest: selector => element && selector.includes(element) },
      preventDefault: () => { prevented = true; }, ...extra,
    });
    return prevented;
  }
  for (const element of ['button', 'input', 'summary']) assert.equal(press(' ', element), false);
  assert.equal(press('ArrowLeft', '', { altKey: true }), false);
  assert.equal(press(' ', '', { repeat: true }), false);
  assert.deepEqual(actions, []);
  assert.equal(press(' ', ''), true);
  assert.equal(press('ArrowRight', ''), true);
  assert.deepEqual(actions, ['toggle', 'seek-by']);
  context.ui.canControl = false;
  assert.equal(press(' ', ''), false);
});

test('only active cameras occupy tiles and camera-off removes a stale feed', () => {
  const box = { children: [], appendChild: element => box.children.push(element) };
  const makeElement = () => {
    const nodes = new Map();
    const element = {
      dataset: {}, classList: { toggle() {} },
      remove: () => { box.children = box.children.filter(child => child !== element); },
      querySelector(selector) {
        if (!nodes.has(selector)) {
          const node = selector === '.cam-avatar'
            ? { querySelector: () => ({ style: {} }) }
            : { srcObject: null, play: () => Promise.resolve() };
          nodes.set(selector, node);
        }
        return nodes.get(selector);
      },
    };
    return element;
  };
  const stream = {};
  const context = vm.createContext({
    document: { createElement: makeElement }, $: () => box,
    ui: {
      people: [{ id: 'host', name: 'Host', me: true, cam: false }, { id: 'guest', name: 'Guest', cam: true }],
      cams: [{ id: 'host', sid: 'old', self: true }, { id: 'guest', sid: 'live' }],
    },
    streams: new Map([['live', stream]]), initials: name => name[0], hue: () => 0,
  });
  const start = source.indexOf('function renderCams()');
  vm.runInContext(source.slice(start, source.indexOf('function closeRtc()', start)), context);
  context.renderCams();
  assert.deepEqual(box.children.map(camera => camera.dataset.key), ['guest']);
  assert.equal(box.children[0].querySelector('video').srcObject, stream);
  context.ui.people[1].cam = false;
  context.renderCams();
  assert.equal(box.children.length, 0);
});

test('sidebar device icons expose an accessible on/off state', () => {
  const html = read('sidebar.html');
  for (const [id, title] of [['camBtn', 'Camera'], ['micBtn', 'Microphone']]) {
    const markup = html.match(new RegExp(`<button[^>]+id="${id}"[^>]*>[\\s\\S]*?</button>`))[0];
    assert.match(markup, new RegExp(`aria-label="${title}" aria-pressed="false"`));
    assert.match(markup, /<svg[^>]+aria-hidden="true"/);
  }
  const context = vm.createContext({ ui: { canCam: true } });
  const start = source.indexOf('function renderMediaButton(');
  vm.runInContext(source.slice(start, source.indexOf('function livePos()', start)), context);
  const button = { attributes: {}, classList: { toggle() {} }, setAttribute(name, value) { this.attributes[name] = value; } };
  context.renderMediaButton(button, 'microphone', true);
  assert.equal(button.attributes['aria-pressed'], 'true');
  assert.equal(button.title, 'Turn microphone off');
  context.ui.canCam = false;
  context.renderMediaButton(button, 'microphone', false);
  assert.equal(button.attributes['aria-pressed'], 'false');
  assert.equal(button.disabled, true);
});
