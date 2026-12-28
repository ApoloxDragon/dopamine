// esbuild plugin: stands in for Node-only modules the players import (electron-log, fs-extra), so they bundle for a plain page.
// esbuild plugin: what the players import but a browser page does not have.
module.exports = () => ({
    name: 'stub-node',
    setup(build) {
        const stubs = {
            'electron-log': 'export default { error: (...a) => console.log("[electron-log]", ...a), warn() {}, info() {} };',
            // Reads files like fs-extra does, through fetch (the page is a file:// page).
            'fs-extra': `
                const load = async (p) => { const r = await fetch('file://' + encodeURI(p).replace(/#/g, '%23')); return new Uint8Array(await r.arrayBuffer()); };
                export const open = async (p) => load(p);
                export const close = async () => undefined;
                export const read = async (file, buffer, offset, length, position) => {
                    const part = file.subarray(position, position + length); buffer.set(part, offset); return { buffer, bytesRead: part.length }; };
                export const readFile = async (p) => window.Buffer.from(await load(p));`,
        };
        build.onResolve({ filter: /^(electron-log|fs-extra)$/ }, (a) => ({ path: a.path, namespace: 'node-stub' }));
        build.onResolve({ filter: /^spessasynth_core$/ }, () => ({ path: 'spessasynth_core', external: true }));
        build.onLoad({ filter: /.*/, namespace: 'node-stub' }, (a) => ({ contents: stubs[a.path], loader: 'js' }));
        build.onLoad({ filter: /buffer-global$/ }, () => undefined);
    },
});
