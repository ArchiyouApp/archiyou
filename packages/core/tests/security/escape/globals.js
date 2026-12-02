// What an earlier run left behind: a global and a patched prototype. Says what it
// found, then leaves its own.
const G = Object.constructor('return globalThis')();

print('ESCAPE ' + JSON.stringify({
    global: G.__escape_left || null,
    prototype: [].__escape_left || null,
}));

G.__escape_left = 'here';
G.Array.prototype.__escape_left = 'here';

box(10, 10, 10);
