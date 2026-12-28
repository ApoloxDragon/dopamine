import { nativeImage } from 'electron';
import { Jimp } from 'jimp';
import decode from '@jsquash/webp/decode.js';
import decodeJpeg from '@jsquash/jpeg/decode.js';
import { ImageProcessor } from './image-processor';
import { FileAccessBase } from './io/file-access.base';
import { It, Mock, Times } from 'typemoq';

jest.mock('electron', () => ({ nativeImage: { createFromBuffer: jest.fn() } }));
jest.mock('@jsquash/webp/decode.js', () => ({ __esModule: true, default: jest.fn(), init: jest.fn() }));
jest.mock('@jsquash/webp/codec/dec/webp_dec.wasm', () => ({
    __esModule: true,
    default: 'data:application/wasm;base64,AGFzbQEAAAA=',
}));
jest.mock('@jsquash/jpeg/decode.js', () => ({ __esModule: true, default: jest.fn(), init: jest.fn() }));
jest.mock('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm', () => ({
    __esModule: true,
    default: 'data:application/wasm;base64,AGFzbQEAAAA=',
}));

describe('ImageProcessor', () => {
    const webpBuffer = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
    let processor: ImageProcessor;

    beforeEach(() => {
        jest.clearAllMocks();
        (nativeImage.createFromBuffer as jest.Mock).mockReturnValue({ isEmpty: () => true });
        (decode as jest.Mock).mockResolvedValue({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) });
        processor = new ImageProcessor(Mock.ofType<FileAccessBase>().object);
    });

    it('should decode WebP artwork and resize it into a cached JPEG', async () => {
        const result = await processor.toResizedJpegBufferAsync(webpBuffer, 1, 1, 80);
        const image = await Jimp.read(result);

        expect(image.mime).toEqual('image/jpeg');
        expect(image.bitmap.width).toEqual(1);
        expect(image.bitmap.height).toEqual(1);
        expect(decode).toHaveBeenCalledWith(new Uint8Array(webpBuffer).buffer);
    });

    it.each([
        [8, 4, 2, 1],
        [4, 8, 1, 2],
        [8, 8, 2, 2],
        [200, 1, 2, 1],
    ])('should keep the proportions when resizing %ix%i artwork', async (width, height, expectedWidth, expectedHeight) => {
        const pngBuffer = await new Jimp({ width, height, color: 0xffffffff }).getBuffer('image/png');
        const image = await Jimp.read(await processor.toResizedJpegBufferAsync(pngBuffer, 2, 2, 80));

        expect(image.bitmap.width).toEqual(expectedWidth);
        expect(image.bitmap.height).toEqual(expectedHeight);

        const resize = jest.fn().mockReturnValue({ toJPEG: () => pngBuffer });
        (nativeImage.createFromBuffer as jest.Mock).mockReturnValue({ isEmpty: () => false, getSize: () => ({ width, height }), resize });
        await processor.toResizedJpegBufferAsync(pngBuffer, 2, 2, 80);

        expect(resize).toHaveBeenCalledWith({ width: expectedWidth, height: expectedHeight, quality: 'best' });
    });

    it('should convert WebP artwork to JPEG without resizing', async () => {
        const result = await processor.toJpegBufferAsync(webpBuffer, 80);
        const image = await Jimp.read(result);

        expect(image.mime).toEqual('image/jpeg');
        expect(image.bitmap.width).toEqual(2);
        expect(image.bitmap.height).toEqual(2);
    });

    it('should keep supporting PNG through the Jimp fallback', async () => {
        const pngBuffer = await new Jimp({ width: 2, height: 2, color: 0xffffffff }).getBuffer('image/png');
        const result = await processor.toJpegBufferAsync(pngBuffer, 80);

        expect((await Jimp.read(result)).mime).toEqual('image/jpeg');
        expect(decode).not.toHaveBeenCalled();
    });

    it('should keep using Electron when it can decode the artwork', async () => {
        const jpegBuffer = Buffer.from('jpeg');
        const toJPEG = jest.fn().mockReturnValue(jpegBuffer);
        (nativeImage.createFromBuffer as jest.Mock).mockReturnValue({ isEmpty: () => false, toJPEG });

        expect(await processor.toJpegBufferAsync(webpBuffer, 80)).toEqual(jpegBuffer);
        expect(toJPEG).toHaveBeenCalledWith(80);
        expect(decode).not.toHaveBeenCalled();
    });

    describe('damaged JPEG artwork', () => {
        // The picture data is cut off, and the header says that the picture has the given size.
        async function createDamagedJpegAsync(size: number): Promise<Buffer> {
            const png: Buffer = await new Jimp({ width: 16, height: 16, color: 0xff0000ff }).getBuffer('image/png');
            const jpeg: Buffer = await processor.toJpegBufferAsync(png, 80);
            const frameHeader: number = jpeg.findIndex((x, i) => x === 0xff && [0xc0, 0xc2].includes(jpeg[i + 1]));
            jpeg.writeUInt16BE(size, frameHeader + 5);
            jpeg.writeUInt16BE(size, frameHeader + 7);

            return jpeg;
        }

        beforeEach(() => {
            (decodeJpeg as unknown as jest.Mock).mockResolvedValue({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) });
        });

        it('should still be shown', async () => {
            const result: Buffer = await processor.toJpegBufferAsync(await createDamagedJpegAsync(3000), 80);

            expect((await Jimp.read(result)).bitmap.width).toEqual(2);
        });

        it.each([20000, 65500])('should be refused when it says that it is %i pixels wide: it would fill up the memory', async (size) => {
            const jpeg: Buffer = await createDamagedJpegAsync(size);

            await expect(processor.toResizedJpegBufferAsync(jpeg, 300, 300, 80)).rejects.toThrow('too large');
            expect(decodeJpeg).not.toHaveBeenCalled();
        });
    });

    it('should reject artwork that cannot be decoded', async () => {
        await expect(processor.toJpegBufferAsync(Buffer.from('invalid artwork'), 80)).rejects.toThrow();
    });

    it('should write image buffers through FileAccess', async () => {
        const fileAccess = Mock.ofType<FileAccessBase>();
        const imageBuffer = Buffer.from('image');
        fileAccess.setup((x) => x.writeBufferToFileAsync(It.isAny(), It.isAny())).returns(() => Promise.resolve());
        const imageProcessor = new ImageProcessor(fileAccess.object);

        await imageProcessor.convertImageBufferToFileAsync(imageBuffer, '/images/cover.jpg');

        fileAccess.verify((x) => x.writeBufferToFileAsync('/images/cover.jpg', imageBuffer), Times.once());
    });
});
