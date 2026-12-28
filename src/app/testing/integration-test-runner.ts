import { Injectable } from '@angular/core';
import { AZLyricsApi } from '../common/api/lyrics/a-z-lyrics.api';
import { Lyrics } from '../common/api/lyrics/lyrics';

@Injectable()
export class IntegrationTestRunner {
    public constructor(private azLyricsApi: AZLyricsApi) {}

    public async executeTestsAsync(): Promise<void> {
        await this.getLyricsFromAZLyricsTestAsync();
    }

    private async getLyricsFromAZLyricsTestAsync(): Promise<void> {
        const lyrics: Lyrics = await this.azLyricsApi.getLyricsAsync('Massive Attack', 'Teardrop');
        this.assertIsTrue('getLyricsFromAZLyricsTestAsync', lyrics.text.startsWith('Love, love is a verb'));
    }

    private assertIsTrue(testName: string, condition: boolean): void {
        if (!condition) {
            throw new Error(`${testName} FAILED`);
        }
    }
}
