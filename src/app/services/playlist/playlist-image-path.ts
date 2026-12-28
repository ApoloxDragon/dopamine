/**
 * Dopamine saves its own copy of a chosen cover next to the playlist, as "<playlist name>-<guid>-.<extension>".
 * A picture that merely starts with the name of the playlist can be shown as its cover, but it is a file of the user, or the cover of
 * another playlist ("Rocky" next to "Rock"). Only our own copy may ever be deleted.
 */
export class PlaylistImagePath {
    private static readonly createdSuffix: RegExp = /^-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-\.(png|jpg|jpeg)$/i;

    public static isCreatedByDopamine(playlistPathWithoutExtension: string, imagePath: string): boolean {
        return (
            playlistPathWithoutExtension.length > 0 &&
            imagePath.startsWith(playlistPathWithoutExtension) &&
            PlaylistImagePath.createdSuffix.test(imagePath.substring(playlistPathWithoutExtension.length))
        );
    }
}
