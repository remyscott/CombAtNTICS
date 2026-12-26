// The Chat page between polls: what is drawn stays drawn. Run on a DOM just big enough for it (h() and the page's own calls).
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
  constructor(tag = '', text = '') { this.tagName = tag.toUpperCase(); this.text = text; this.childNodes = []; this.parent = null; this.className = ''; this.style = {}; this.on = {}; this.attrs = {}; this.value = ''; }
  get firstChild() { return this.childNodes[0] || null; }
  get childElementCount() { return this.childNodes.filter((n) => n.tagName).length; }
  get offsetParent() { return {}; }
  get textContent() { return this.tagName ? this.childNodes.map((n) => n.textContent).join('') : this.text; }
  set textContent(t) { this.childNodes = []; this.append(String(t)); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { this.on[type] = fn; }
  contains(n) { return n === this || this.childNodes.some((c) => c.contains(n)); }
  remove() { if (this.parent) { this.parent.childNodes = this.parent.childNodes.filter((n) => n !== this); this.parent = null; } }
  append(...nodes) { for (const n of nodes) this.insertBefore(n, null); }
  insertBefore(n, before) {
    const node = n instanceof Node ? n : new Node('', String(n));
    node.remove();
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, node);
    node.parent = this;
  }
  all(cls) { return this.childNodes.flatMap((n) => [...(n.className.split(' ').includes(cls) ? [n] : []), ...n.all(cls)]); }
}
Object.assign(globalThis, { Node, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (fn) => setImmediate(fn) });
globalThis.document = { hidden: false, createElement: (tag) => new Node(tag), addEventListener() {} };

const { createChatPage } = await import('../public/js/ui/chatpage.js');
const at = Date.now() - 60000;
const say = (id, sid, text) => ({ id, sid, name: sid, role: 'player', text, at: at + id });

test('a poll keeps the messages already drawn, moves only the presence that changed, and says when it cannot get through', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ann = { sid: 'ann', name: 'ann', lobby: null }, bob = { sid: 'bob', name: 'bob', lobby: null };
  let answer = { me: 'me', messages: [say(1, 'ann', 'one'), say(2, 'bob', 'two')], online: { count: 2, playing: 0, people: [ann, bob] } };
  const page = createChatPage({ api: { chat: async () => { if (answer instanceof Error) throw answer; return answer; } }, getUser: () => null });
  t.after(() => page.setActive(false));
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(setImmediate); };
  const poll = async (next) => { answer = next; t.mock.timers.tick(3000); await settle(); };
  page.setActive(true);
  await settle();
  const first = page.el.all('chat-message'), people = page.el.all('chat-who-name');
  assert.equal(first.length, 2);
  assert.equal(page.el.all('chat-who-count')[0].textContent, '2 online');

  // Bob drops into an arena and Ann says more: the same nodes stay, Bob's chip changes, one message is added.
  await poll({ me: 'me', messages: [say(3, 'ann', 'three')], online: { count: 2, playing: 1, people: [ann, { ...bob, lobby: { id: 'a', name: 'Arena' } }] } });
  const then = page.el.all('chat-message');
  assert.equal(then.length, 3);
  assert.ok(then[0] === first[0] && then[1] === first[1], 'drawn once');
  assert.equal(then[1].all('chat-where').length, 1);
  assert.equal(then[1].all('chat-here').length, 0);
  assert.ok(page.el.all('chat-who-name')[0] === people[0], 'a name that did not change keeps its key');

  await poll(new Error('no server'));
  assert.equal(page.el.all('chat-who-count')[0].textContent, 'Reconnecting…');
  assert.equal(page.el.all('chat-message').length, 3);
  await poll({ me: 'me', messages: [], online: { count: 1, playing: 0, people: [ann] } });
  assert.equal(page.el.all('chat-who-count')[0].textContent, '1 online');
  assert.equal(page.el.all('chat-who-name').length, 1);
  assert.equal(then[1].all('chat-where').length, 0, 'gone from the site: no chip');

  // An admin clears the chat: only the notice is left.
  await poll({ me: 'me', messages: [{ id: 4, role: 'clear', sid: '', text: 'Chat cleared', at }], online: { count: 1, playing: 0, people: [ann] } });
  assert.equal(page.el.all('chat-message').length, 0);
  assert.equal(page.el.all('chat-notice').length, 1);
});

test('a request that never reaches the server fails in plain words', async (t) => {
  const { api } = await import('../public/js/auth-client.js');
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(api.chat(0), /Could not reach the server/);
});
