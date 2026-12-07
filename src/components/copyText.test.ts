import { copyInBrowser } from './copyText';

describe('copyInBrowser', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('puts the text on the clipboard', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyInBrowser('C:\\Program Files\\A\\a.exe');
    expect(writeText).toHaveBeenCalledWith('C:\\Program Files\\A\\a.exe');
  });

  it('fails with a reason, instead of throwing before it returns, when the browser offers no clipboard', async () => {
    vi.stubGlobal('navigator', {});
    const copying = copyInBrowser('x');
    await expect(copying).rejects.toThrow('This browser does not let the page copy text.');
  });
});
