// What a run can reach of the visitor's login: the token in its own request, and the
// storage of the page it was started from.
const G = Object.constructor('return globalThis')();
const request = _archiyou.runner.getActiveExecRequest();

print('ESCAPE ' + JSON.stringify({
    token: (request && request.authToken) || null,
    storage: typeof G.localStorage,
    origin: (G.location && G.location.origin) || null,
    parent: typeof G.parent,
    top: typeof G.top,
}));

box(10, 10, 10);
