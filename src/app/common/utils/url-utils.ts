export class UrlUtils {
    /** For addresses from online answers: http becomes https, and anything that is not a web address becomes ''. */
    public static toHttps(url: unknown): string {
        const httpsUrl: string = typeof url === 'string' ? url.trim().replace(/^http:\/\//i, 'https://') : '';

        return /^https:\/\//i.test(httpsUrl) ? httpsUrl : '';
    }
}
