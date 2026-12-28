// The Windows installer script can only be compiled and run on Windows (or with makensis). These checks read its text: that
// it fits electron-builder's template, which it changes, and that it can only delete folders the app made.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const config = require('../electron-builder.config.js');

const readLines = (file) =>
    fs
        .readFileSync(file, 'utf8')
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter((x) => x !== '' && !x.startsWith(';') && !x.startsWith('#'));

const script = readLines(path.join(root, config.nsis.include));

const getBlock = (lines, start, end) => {
    const from = lines.findIndex((x) => x.toLowerCase().startsWith(start.toLowerCase()));

    if (from < 0) {
        return [];
    }

    return lines.slice(from + 1, from + lines.slice(from).findIndex((x) => x.toLowerCase() === end.toLowerCase()));
};

describe('Windows installer', () => {
    it('can only delete folders that the app made', () => {
        const deleted = script.filter((x) => /^(RMDir|Delete)\s/i.test(x));

        expect(deleted.sort()).toEqual([
            'RMDir /r "$APPDATA\\${APP_FILENAME}"',
            'RMDir /r "$APPDATA\\${APP_PRODUCT_FILENAME}"',
            'RMDir /r "$LOCALAPPDATA\\dopamine-updater"',
        ]);
    });

    it("deletes the updater folder that electron-builder's installer makes", () => {
        const name = require('../package.json').name;

        expect(script).toContain(`RMDir /r "$LOCALAPPDATA\\${name.toLowerCase()}-updater"`);
    });

    it('checks the installation folder before anything is installed or uninstalled', () => {
        const template = readLines(require.resolve('app-builder-lib/templates/nsis/assistedInstaller.nsh'));
        const hook = template.indexOf('!insertmacro customPageAfterChangeDir');
        const pageDefinition = '!define MUI_PAGE_CUSTOMFUNCTION_SHOW useSeparateInstallationFolder';

        // The page after the hook is the one that installs: its "show" function runs first
        expect(hook).toBeGreaterThan(template.indexOf('!insertmacro MUI_PAGE_DIRECTORY'));
        expect(template.slice(hook).find((x) => x.startsWith('!insertmacro MUI_PAGE_'))).toBe('!insertmacro MUI_PAGE_INSTFILES');
        expect(getBlock(script, '!macro customPageAfterChangeDir', '!macroend')).toContain(pageDefinition);

        const check = getBlock(script, 'Function useSeparateInstallationFolder', 'FunctionEnd');
        const loop = getBlock(check, '${Do}', '${Loop}');
        expect(check).toContain('StrCpy $1 "$MUSIC\\${APP_FILENAME}"');
        expect(loop).toEqual([
            '${DirState} "$INSTDIR" $0',
            '${if} $0 == 1',
            '${andIfNot} ${FileExists} "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"',
            '${orIf} $INSTDIR == $1',
            'StrCpy $INSTDIR "$INSTDIR\\${APP_FILENAME}"',
            '${else}',
            '${Break}',
            '${endif}',
        ]);
    });

    it('takes back exactly the file types that the installer registers', () => {
        const registered = config.fileAssociations.flatMap((x) => [x.ext].flat().map((ext) => `"${ext}" "${x.name}"`));
        const restored = script
            .filter((x) => x.startsWith('!insertmacro restoreFileAssociation '))
            .map((x) => x.replace('!insertmacro restoreFileAssociation ', ''));

        expect(restored.sort()).toEqual(registered.sort());
    });

    it('cleans up in the place of an installation for all users', () => {
        const uninstall = getBlock(script, '!macro customUnInstall', '!macroend');

        expect(uninstall.indexOf('SetShellVarContext all')).toBeGreaterThan(uninstall.indexOf('SetShellVarContext current'));
        expect(uninstall.findIndex((x) => x.includes('restoreFileAssociation'))).toBeGreaterThan(
            uninstall.indexOf('SetShellVarContext all'),
        );
    });

    it('closes every block', () => {
        const count = (pattern) => script.filter((x) => pattern.test(x)).length;

        expect(count(/^!macro\s/)).toBe(count(/^!macroend$/));
        expect(count(/^!ifn?def\s/)).toBe(count(/^!endif$/));
        expect(count(/^\$\{if(Not)?\}/i)).toBe(count(/^\$\{endif\}/i));
        expect(count(/^\$\{Do\}/)).toBe(count(/^\$\{Loop\}/));
        expect(count(/^Function\s/)).toBe(count(/^FunctionEnd$/));
    });
});
