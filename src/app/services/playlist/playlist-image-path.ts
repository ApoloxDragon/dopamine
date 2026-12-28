/**
 * Dopamine saves its own copy of a chosen cover next to the playlist, as "<playlist name>-<guid>-.<extension>".
 * A picture with exactly the name of the playlist ("Rock.jpg" next to "Rock.m3u") is shown as its cover too, but it is a file of the
 * user. Only our own copy may ever be deleted.
 */
export class PlaylistImagePath {
    private static readonly createdSuffix: RegExp = /^-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-\.(png|jpg|jpeg|bmp)$/i;

    public static isCreatedByDopamine(playlistPathWithoutExtension: string, imagePath: string): boolean {
        return (
            playlistPathWithoutExtension.length > 0 &&
            imagePath.startsWith(playlistPathWithoutExtension) &&
            PlaylistImagePath.createdSuffix.test(imagePath.substring(playlistPathWithoutExtension.length))
        );
    }
}
