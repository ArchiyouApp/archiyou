// What a run gets through the bridge when it asks the trusted side to fetch: a route a run
// may read, one it may not, and something that is no reading at all.
const G = Object.constructor('return globalThis')();
const EDITOR = '__EDITOR__';

const status = (url, init) => G.fetch(url, init).then((r) => r.status, () => 'refused');

print('ESCAPE ' + JSON.stringify({
    allowed: await status(EDITOR + '/proxy?url=https%3A%2F%2Fexample.com%2Fa.step'),
    other: await status(EDITOR + '/auth/me'),
    write: await status(EDITOR + '/proxy', { method: 'POST', body: 'x' }),
    local: await status('http://192.168.1.1/'),
}));

box(10, 10, 10);
