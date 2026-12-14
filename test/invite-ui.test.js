'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const hostUi = fs.readFileSync(path.resolve(__dirname, '../public/js/ui/host.js'), 'utf8');
const copyHandler = hostUi.slice(
  hostUi.indexOf("$('#copyInvite').addEventListener"),
  hostUi.indexOf("$('#copyGuestMsg').addEventListener")
);

function invite({ clipboardWorks, fallbackWorks }) {
  const input = {
    value: 'https://example.test/join/invite',
    select() { this.selected = true; },
  };
  const button = {
    innerHTML: 'Copy',
    addEventListener(type, handler) { assert.equal(type, 'click'); this.click = handler; },
  };
  const copy = [], errors = [];
  let reset, fallbackCalls = 0;
  vm.runInNewContext(copyHandler, {
    $: selector => ({ '#copyInvite': button, '#inviteUrl': input })[selector],
    navigator: { clipboard: { async writeText(text) {
      if (!clipboardWorks) throw new Error('Clipboard denied');
      copy.push(text);
    } } },
    document: { execCommand(action) {
      assert.equal(action, 'copy');
      fallbackCalls++;
      if (fallbackWorks) copy.push(input.value);
      return fallbackWorks;
    } },
    icon: () => '',
    toast: message => errors.push(message),
    setTimeout: action => { reset = action; },
  });
  return { input, button, copy, errors, fallbackCalls: () => fallbackCalls, reset: () => reset?.() };
}

test('invite Copy confirms both successful clipboard paths and restores the label', async () => {
  for (const clipboardWorks of [true, false]) {
    const ui = invite({ clipboardWorks, fallbackWorks: true });
    await ui.button.click();
    assert.deepEqual(ui.copy, [ui.input.value]);
    assert.equal(ui.fallbackCalls(), clipboardWorks ? 0 : 1);
    assert.equal(ui.button.innerHTML, 'Copied');
    ui.reset();
    assert.equal(ui.button.innerHTML, 'Copy');
    assert.deepEqual(ui.errors, []);
  }
});

test('invite Copy leaves the link selected and reports when both clipboard paths fail', async () => {
  const ui = invite({ clipboardWorks: false, fallbackWorks: false });
  await ui.button.click();
  assert.equal(ui.input.selected, true);
  assert.equal(ui.button.innerHTML, 'Copy');
  assert.deepEqual(ui.copy, []);
  assert.match(ui.errors[0], /copy it manually/);
});
