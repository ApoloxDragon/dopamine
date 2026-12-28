import * as path from 'path';
import { IMock, It, Mock } from 'typemoq';
import { ExternalArtworkPathGetter } from './external-artwork-path-getter';
import { FileAccessBase } from '../../common/io/file-access.base';
import { SettingsBase } from '../../common/settings/settings.base';
import { TrackRepositoryBase } from '../../data/repositories/track-repository.base';

describe('ExternalArtworkPathGetter', () => {
    let fileAccessMock: IMock<FileAccessBase>;
    let externalArtworkPathGetter: ExternalArtworkPathGetter;
    let trackRepositoryMock: IMock<TrackRepositoryBase>;

    const audioFilePath: string = '/home/MyUser/Music/MyMusicFile.mp3';

    beforeEach(() => {
        fileAccessMock = Mock.ofType<FileAccessBase>();

        trackRepositoryMock = Mock.ofType<TrackRepositoryBase>();
        const settingsMock: IMock<SettingsBase> = Mock.ofType<SettingsBase>();
        settingsMock.setup((x) => x.albumKeyIndex).returns(() => '');
        trackRepositoryMock.setup((x) => x.getPathsAndAlbumKeysStartingWith('', '/home/MyUser/Music')).returns(() => []);

        externalArtworkPathGetter = new ExternalArtworkPathGetter(fileAccessMock.object, trackRepositoryMock.object, settingsMock.object);
    });

    describe('getExternalArtworkPath', () => {
        it('should return empty if audio file path is undefined', async () => {
            // Arrange
            fileAccessMock.setup((x) => x.getDirectoryPath(audioFilePath)).returns(() => '/home/MyUser/Music');
            fileAccessMock.setup((x) => x.getFileName('/home/MyUser/Music/MyMusicFile.mp3')).returns(() => 'MyMusicFile.mp3');

            // Act
            const externalArtworkPath: string = await externalArtworkPathGetter.getExternalArtworkPathAsync(undefined);

            // Assert
            expect(externalArtworkPath).toEqual('');
        });

        it('should return empty if there is no file that matches an external artwork pattern in the same directory', async () => {
            // Arrange
            fileAccessMock.setup((x) => x.getDirectoryPath(audioFilePath)).returns(() => '/home/MyUser/Music');
            fileAccessMock.setup((x) => x.getFileName('/home/MyUser/Music/MyMusicFile.mp3')).returns(() => 'MyMusicFile.mp3');

            fileAccessMock
                .setup((x) => x.getFilesInDirectoryAsync('/home/MyUser/Music'))
                .returns(() => Promise.resolve(['/home/MyUser/Music/MyMusicFile.mp3']));

            // Act
            const externalArtworkPath: string = await externalArtworkPathGetter.getExternalArtworkPathAsync(audioFilePath);

            // Assert
            expect(externalArtworkPath).toEqual('');
        });

        async function getExternalArtworkPathAsync(artworkFileName: string): Promise<string> {
            fileAccessMock.reset();
            fileAccessMock.setup((x) => x.getDirectoryPath(audioFilePath)).returns(() => '/home/MyUser/Music');
            fileAccessMock.setup((x) => x.getFileName('/home/MyUser/Music/MyMusicFile.mp3')).returns(() => 'MyMusicFile.mp3');

            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/MyMusicFile.mp3')).returns(() => 'MyMusicFile');

            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/mymusicfile.png')).returns(() => 'mymusicfile');
            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/MyMusicFile.png')).returns(() => 'MyMusicFile');
            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/MyMusicFile.PNG')).returns(() => 'MyMusicFile');

            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/mymusicfile.jpg')).returns(() => 'mymusicfile');
            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/MyMusicFile.jpg')).returns(() => 'MyMusicFile');
            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/MyMusicFile.JPG')).returns(() => 'MyMusicFile');

            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/mymusicfile.jpeg')).returns(() => 'mymusicfile');
            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/MyMusicFile.jpeg')).returns(() => 'MyMusicFile');
            fileAccessMock.setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/MyMusicFile.JPEG')).returns(() => 'MyMusicFile');

            fileAccessMock
                .setup((x) => x.getFileNameWithoutExtension('/home/MyUser/Music/' + artworkFileName))
                .returns(() => artworkFileName.slice(0, -4));

            fileAccessMock
                .setup((x) => x.getFilesInDirectoryAsync('/home/MyUser/Music'))
                .returns(() => Promise.resolve(['/home/MyUser/Music/MyMusicFile.mp3', '/home/MyUser/Music/' + artworkFileName]));

            fileAccessMock.setup((x) => x.getFileName('/home/MyUser/Music/' + artworkFileName)).returns(() => artworkFileName);

            return await externalArtworkPathGetter.getExternalArtworkPathAsync(audioFilePath);
        }

        it('should return a external artwork path if there is an artwork file in the same directory that amtched crieria', async () => {
            // Arrange

            // Act
            const frontPng1ArtworkPath: string = await getExternalArtworkPathAsync('front.png');
            const frontPng2ArtworkPath: string = await getExternalArtworkPathAsync('Front.png');
            const frontPng3ArtworkPath: string = await getExternalArtworkPathAsync('Front.PNG');
            const frontJpg1ArtworkPath: string = await getExternalArtworkPathAsync('front.jpg');
            const frontJpg2ArtworkPath: string = await getExternalArtworkPathAsync('Front.jpg');
            const frontJpg3ArtworkPath: string = await getExternalArtworkPathAsync('Front.JPG');
            const frontJpeg1ArtworkPath: string = await getExternalArtworkPathAsync('front.jpeg');
            const frontJpeg2ArtworkPath: string = await getExternalArtworkPathAsync('Front.jpeg');
            const frontJpeg3ArtworkPath: string = await getExternalArtworkPathAsync('Front.JPEG');

            const coverPng1ArtworkPath: string = await getExternalArtworkPathAsync('cover.png');
            const coverPng2ArtworkPath: string = await getExternalArtworkPathAsync('Cover.png');
            const coverPng3ArtworkPath: string = await getExternalArtworkPathAsync('Cover.PNG');
            const coverJpg1ArtworkPath: string = await getExternalArtworkPathAsync('cover.jpg');
            const coverJpg2ArtworkPath: string = await getExternalArtworkPathAsync('Cover.jpg');
            const coverJpg3ArtworkPath: string = await getExternalArtworkPathAsync('Cover.JPG');
            const coverJpeg1ArtworkPath: string = await getExternalArtworkPathAsync('cover.jpeg');
            const coverJpeg2ArtworkPath: string = await getExternalArtworkPathAsync('Cover.jpeg');
            const coverJpeg3ArtworkPath: string = await getExternalArtworkPathAsync('Cover.JPEG');

            const folderPng1ArtworkPath: string = await getExternalArtworkPathAsync('folder.png');
            const folderPng2ArtworkPath: string = await getExternalArtworkPathAsync('Folder.png');
            const folderPng3ArtworkPath: string = await getExternalArtworkPathAsync('Folder.PNG');
            const folderJpg1ArtworkPath: string = await getExternalArtworkPathAsync('folder.jpg');
            const folderJpg2ArtworkPath: string = await getExternalArtworkPathAsync('Folder.jpg');
            const folderJpg3ArtworkPath: string = await getExternalArtworkPathAsync('Folder.JPG');
            const folderJpeg1ArtworkPath: string = await getExternalArtworkPathAsync('folder.jpeg');
            const folderJpeg2ArtworkPath: string = await getExternalArtworkPathAsync('Folder.jpeg');
            const folderJpeg3ArtworkPath: string = await getExternalArtworkPathAsync('Folder.JPEG');

            const fileNamePng1ArtworkPath: string = await getExternalArtworkPathAsync('mymusicfile.png');
            const fileNamePng2ArtworkPath: string = await getExternalArtworkPathAsync('MyMusicFile.png');
            const fileNamePng3ArtworkPath: string = await getExternalArtworkPathAsync('MyMusicFile.PNG');
            const fileNameJpg1ArtworkPath: string = await getExternalArtworkPathAsync('mymusicfile.jpg');
            const fileNameJpg2ArtworkPath: string = await getExternalArtworkPathAsync('MyMusicFile.jpg');
            const fileNameJpg3ArtworkPath: string = await getExternalArtworkPathAsync('MyMusicFile.JPG');
            const fileNameJpeg1ArtworkPath: string = await getExternalArtworkPathAsync('mymusicfile.jpeg');
            const fileNameJpeg2ArtworkPath: string = await getExternalArtworkPathAsync('MyMusicFile.jpeg');
            const fileNameJpeg3ArtworkPath: string = await getExternalArtworkPathAsync('MyMusicFile.JPEG');

            // Assert
            expect(frontPng1ArtworkPath).toEqual('/home/MyUser/Music/front.png');
            expect(frontPng2ArtworkPath).toEqual('/home/MyUser/Music/Front.png');
            expect(frontPng3ArtworkPath).toEqual('/home/MyUser/Music/Front.PNG');
            expect(frontJpg1ArtworkPath).toEqual('/home/MyUser/Music/front.jpg');
            expect(frontJpg2ArtworkPath).toEqual('/home/MyUser/Music/Front.jpg');
            expect(frontJpg3ArtworkPath).toEqual('/home/MyUser/Music/Front.JPG');
            expect(frontJpeg1ArtworkPath).toEqual('/home/MyUser/Music/front.jpeg');
            expect(frontJpeg2ArtworkPath).toEqual('/home/MyUser/Music/Front.jpeg');
            expect(frontJpeg3ArtworkPath).toEqual('/home/MyUser/Music/Front.JPEG');

            expect(coverPng1ArtworkPath).toEqual('/home/MyUser/Music/cover.png');
            expect(coverPng2ArtworkPath).toEqual('/home/MyUser/Music/Cover.png');
            expect(coverPng3ArtworkPath).toEqual('/home/MyUser/Music/Cover.PNG');
            expect(coverJpg1ArtworkPath).toEqual('/home/MyUser/Music/cover.jpg');
            expect(coverJpg2ArtworkPath).toEqual('/home/MyUser/Music/Cover.jpg');
            expect(coverJpg3ArtworkPath).toEqual('/home/MyUser/Music/Cover.JPG');
            expect(coverJpeg1ArtworkPath).toEqual('/home/MyUser/Music/cover.jpeg');
            expect(coverJpeg2ArtworkPath).toEqual('/home/MyUser/Music/Cover.jpeg');
            expect(coverJpeg3ArtworkPath).toEqual('/home/MyUser/Music/Cover.JPEG');

            expect(folderPng1ArtworkPath).toEqual('/home/MyUser/Music/folder.png');
            expect(folderPng2ArtworkPath).toEqual('/home/MyUser/Music/Folder.png');
            expect(folderPng3ArtworkPath).toEqual('/home/MyUser/Music/Folder.PNG');
            expect(folderJpg1ArtworkPath).toEqual('/home/MyUser/Music/folder.jpg');
            expect(folderJpg2ArtworkPath).toEqual('/home/MyUser/Music/Folder.jpg');
            expect(folderJpg3ArtworkPath).toEqual('/home/MyUser/Music/Folder.JPG');
            expect(folderJpeg1ArtworkPath).toEqual('/home/MyUser/Music/folder.jpeg');
            expect(folderJpeg2ArtworkPath).toEqual('/home/MyUser/Music/Folder.jpeg');
            expect(folderJpeg3ArtworkPath).toEqual('/home/MyUser/Music/Folder.JPEG');

            expect(fileNamePng1ArtworkPath).toEqual('/home/MyUser/Music/mymusicfile.png');
            expect(fileNamePng2ArtworkPath).toEqual('/home/MyUser/Music/MyMusicFile.png');
            expect(fileNamePng3ArtworkPath).toEqual('/home/MyUser/Music/MyMusicFile.PNG');
            expect(fileNameJpg1ArtworkPath).toEqual('/home/MyUser/Music/mymusicfile.jpg');
            expect(fileNameJpg2ArtworkPath).toEqual('/home/MyUser/Music/MyMusicFile.jpg');
            expect(fileNameJpg3ArtworkPath).toEqual('/home/MyUser/Music/MyMusicFile.JPG');
            expect(fileNameJpeg1ArtworkPath).toEqual('/home/MyUser/Music/mymusicfile.jpeg');
            expect(fileNameJpeg2ArtworkPath).toEqual('/home/MyUser/Music/MyMusicFile.jpeg');
            expect(fileNameJpeg3ArtworkPath).toEqual('/home/MyUser/Music/MyMusicFile.JPEG');
        });

        async function getArtworkPathForAlbumsAsync(artworkFileName: string, albumKeys: string[]): Promise<string> {
            const tracks = albumKeys.map((albumKey, i) => ({ path: `/home/MyUser/Music/${i}.mp3`, albumKey }));
            trackRepositoryMock.reset();
            trackRepositoryMock.setup((x) => x.getPathsAndAlbumKeysStartingWith('', '/home/MyUser/Music')).returns(() => tracks);

            const artworkPathPromise: Promise<string> = getExternalArtworkPathAsync(artworkFileName);
            tracks.forEach((track) => fileAccessMock.setup((x) => x.getDirectoryPath(track.path)).returns(() => '/home/MyUser/Music'));

            return await artworkPathPromise;
        }

        it('should return a folder image if the folder contains a single album', async () => {
            expect(await getArtworkPathForAlbumsAsync('folder.jpg', ['a', 'a', ''])).toEqual('/home/MyUser/Music/folder.jpg');
        });

        it('should not return a folder image if the folder contains multiple albums', async () => {
            expect(await getArtworkPathForAlbumsAsync('folder.jpg', ['a', 'b'])).toEqual('');
        });

        it('should return an image named after the audio file if the folder contains multiple albums', async () => {
            expect(await getArtworkPathForAlbumsAsync('MyMusicFile.jpg', ['a', 'b'])).toEqual('/home/MyUser/Music/MyMusicFile.jpg');
        });

        it('should not return a external artwork path if there is an artwork file in the same directory that does not match criteria', async () => {
            // Arrange

            // Act
            const artworkPath: string = await getExternalArtworkPathAsync('does_not_match.jpg');

            // Assert
            expect(artworkPath).toEqual('');
        });
    });

    describe('artwork subfolders', () => {
        const album: string = '/music/1970 - Paranoid [UK Vinyl LP]';
        const track: string = `${album}/01. War Pigs.flac`;

        function setup(
            files: Record<string, string[] | Error>,
            folders: string[] | Error,
            tracks: { path: string; albumKey: string }[] = [],
        ): ExternalArtworkPathGetter {
            const mock: IMock<FileAccessBase> = Mock.ofType<FileAccessBase>();
            mock.setup((x) => x.getDirectoryPath(It.isAnyString())).returns((p: string) => p.substring(0, p.lastIndexOf('/')));
            mock.setup((x) => x.getFileNameWithoutExtension(It.isAnyString())).returns((p: string) => path.posix.parse(p).name);
            mock.setup((x) => x.getFileName(It.isAnyString())).returns((p: string) => p.substring(p.lastIndexOf('/') + 1));
            mock.setup((x) => x.getFilesInDirectoryAsync(It.isAnyString())).returns((d: string) => {
                const result = files[d] ?? [];
                return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
            });
            mock.setup((x) => x.getDirectoriesInDirectoryAsync(It.isAnyString())).returns(() =>
                folders instanceof Error ? Promise.reject(folders) : Promise.resolve(folders),
            );
            const repositoryMock: IMock<TrackRepositoryBase> = Mock.ofType<TrackRepositoryBase>();
            repositoryMock.setup((x) => x.getPathsAndAlbumKeysStartingWith('2', album)).returns(() => tracks);
            const settingsMock: IMock<SettingsBase> = Mock.ofType<SettingsBase>();
            settingsMock.setup((x) => x.albumKeyIndex).returns(() => '2');
            return new ExternalArtworkPathGetter(mock.object, repositoryMock.object, settingsMock.object);
        }

        it('should find the cover in an Artwork subfolder, whatever the case (vinyl rips)', async () => {
            const getter = setup(
                { [album]: [track], [`${album}/Artwork`]: [`${album}/Artwork/DSC04698.JPG`, `${album}/Artwork/Front.JPG`] },
                [`${album}/Artwork`],
            );

            expect(await getter.getExternalArtworkPathAsync(track)).toEqual(`${album}/Artwork/Front.JPG`);
        });

        it('should prefer a cover in the album folder itself', async () => {
            const getter = setup({ [album]: [track, `${album}/folder.jpg`], [`${album}/Scans`]: [`${album}/Scans/front.jpg`] }, [
                `${album}/Scans`,
            ]);

            expect(await getter.getExternalArtworkPathAsync(track)).toEqual(`${album}/folder.jpg`);
        });

        it('should prefer front over folder, whatever order the files are listed in', async () => {
            const getter = setup({ [album]: [track, `${album}/folder.jpg`, `${album}/front.jpg`] }, []);

            expect(await getter.getExternalArtworkPathAsync(track)).toEqual(`${album}/front.jpg`);
        });

        // Trying to break it.

        it('should ignore subfolders with other names and scans that are not covers', async () => {
            const getter = setup(
                {
                    [album]: [track],
                    [`${album}/Artwork Old`]: [`${album}/Artwork Old/front.jpg`],
                    [`${album}/CD1`]: [`${album}/CD1/cover.jpg`],
                    [`${album}/Scans`]: [`${album}/Scans/book0001.jpg`, `${album}/Scans/cd0001.jpg`],
                },
                [`${album}/Artwork Old`, `${album}/CD1`, `${album}/Scans`],
            );

            expect(await getter.getExternalArtworkPathAsync(track)).toEqual('');
        });

        it('should survive folders it cannot list, and keep looking in the next one', async () => {
            const getter = setup(
                { [album]: [track], [`${album}/Artwork`]: new Error('EACCES'), [`${album}/Covers`]: [`${album}/Covers/Cover.png`] },
                [`${album}/Artwork`, `${album}/Covers`],
            );

            expect(await getter.getExternalArtworkPathAsync(track)).toEqual(`${album}/Covers/Cover.png`);
            expect(await setup({ [album]: [track] }, new Error('EACCES')).getExternalArtworkPathAsync(track)).toEqual('');
        });

        it('should not take a folder named like a cover for the cover', async () => {
            const getter = setup({ [album]: [track], [`${album}/Artwork`]: [] }, [`${album}/Artwork`, `${album}/cover.jpg`]);

            expect(await getter.getExternalArtworkPathAsync(track)).toEqual('');
        });

        describe('folders with several albums', () => {
            const cd1: string = `${album}/CD1.flac`;
            const cd2: string = `${album}/CD2.flac`;
            const cueAlbums = [
                { path: `${cd1}|1`, albumKey: 'set (cd 1)' },
                { path: `${cd1}|2`, albumKey: 'set (cd 1)' },
                { path: `${cd2}|1`, albumKey: 'set (cd 2)' },
            ];
            const looseSongs = [
                { path: track, albumKey: 'a' },
                { path: `${album}/other.mp3`, albumKey: 'b' },
            ];
            const files = [cd1, cd2, track, `${album}/other.mp3`, `${album}/cover.jpg`];

            it.each([cd1, cd2])('should use the folder image for every CUE album of a set (%s)', async (audioPath) => {
                expect(await setup({ [album]: files }, [], cueAlbums).getExternalArtworkPathAsync(audioPath)).toEqual(`${album}/cover.jpg`);
            });

            it('should use an image in an artwork subfolder for every CUE album of a set', async () => {
                const getter = setup(
                    { [album]: [cd1, cd2], [`${album}/Scans`]: [`${album}/Scans/front.jpg`] },
                    [`${album}/Scans`],
                    cueAlbums,
                );

                expect(await getter.getExternalArtworkPathAsync(cd2)).toEqual(`${album}/Scans/front.jpg`);
            });

            it('should keep the image for a CUE album between loose songs, but not guess for those songs', async () => {
                const getter = setup({ [album]: files }, [], [...looseSongs, ...cueAlbums]);

                expect(await getter.getExternalArtworkPathAsync(cd1)).toEqual(`${album}/cover.jpg`);
                expect(await getter.getExternalArtworkPathAsync(track)).toEqual('');
            });

            it('should not count CUE albums, subfolders and folders with a longer name as other albums for a normal song', async () => {
                const tracks = [
                    looseSongs[0],
                    ...cueAlbums,
                    { path: `${album}/Bonus/x.flac`, albumKey: 'x' },
                    { path: `${album} 2/y.flac`, albumKey: 'y' },
                    { path: `${album}/z.flac`, albumKey: '' },
                ];

                expect(await setup({ [album]: files }, [], tracks).getExternalArtworkPathAsync(track)).toEqual(`${album}/cover.jpg`);
            });

            it('should only take an image named after the song from an artwork subfolder when songs of several albums are mixed', async () => {
                const covers: string = `${album}/Covers`;
                const inCovers = (...names: string[]) => ({ [album]: files, [covers]: names.map((x) => `${covers}/${x}`) });

                expect(await setup(inCovers('front.jpg'), [covers], looseSongs).getExternalArtworkPathAsync(track)).toEqual('');
                expect(
                    await setup(inCovers('front.jpg', '01. War Pigs.jpg'), [covers], looseSongs).getExternalArtworkPathAsync(track),
                ).toEqual(`${covers}/01. War Pigs.jpg`);
            });

            it('should not take a song for a CUE album because its name looks like one', async () => {
                const tracks = [...looseSongs, { path: `${album}/a|b.flac`, albumKey: 'c' }, { path: `${album}/|1`, albumKey: 'd' }];

                expect(await setup({ [album]: files }, [], tracks).getExternalArtworkPathAsync(`${album}/a|b.flac`)).toEqual('');
            });
        });
    });
});
