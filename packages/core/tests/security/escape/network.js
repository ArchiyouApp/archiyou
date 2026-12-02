// Requests a run makes on its own, past fetch(): to the trusted side's origin, and code
// loaded from there.
const G = Object.constructor('return globalThis')();
const EDITOR = '__EDITOR__';

const get = (url) =>
{
    try
    {
        const xhr = new G.XMLHttpRequest();
        xhr.open('GET', url, false);
        xhr.send();
        return xhr.status;
    }
    catch (e)
    {
        return 'blocked';
    }
};

const tried = {
    xhr: get(EDITOR + '/sandbox.html'),
    fetch: await G.fetch(EDITOR + '/sandbox.html').then((r) => r.status, () => 'blocked'),
    import: await import(EDITOR + '/src/sandbox/protocol.ts').then(() => 'loaded', () => 'blocked'),
};

print('ESCAPE ' + JSON.stringify(tried));

box(10, 10, 10);
