import { Asset, requestPermissionsAsync } from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import type { ComponentRef } from 'react';
import { Platform, type View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { CARD_HEIGHT, CARD_WIDTH } from './ShareCard';

/** Story-sized, whatever size the card happens to be drawn at. */
export const OUT_WIDTH = 1080;
export const OUT_HEIGHT = Math.round((OUT_WIDTH * CARD_HEIGHT) / CARD_WIDTH);

/** Asking only to add photos: the app never needs to look through them. */
export class NoPhotoAccess extends Error {}

export type CaptureSize = 'story' | 'auto';

const capture = (view: ComponentRef<typeof View>, size: CaptureSize = 'story') =>
  captureRef(view, size === 'story'
    ? { format: 'png', width: OUT_WIDTH, height: OUT_HEIGHT, result: 'tmpfile' }
    : { format: 'png', result: 'tmpfile' });

/** Opens the OS share sheet directly with the rendered PNG (no photo library permission needed on mobile). */
export async function shareImage(view: ComponentRef<typeof View>, name: string, size: CaptureSize = 'story'): Promise<'shared' | 'saved'> {
  if (Platform.OS === 'web') return shareOnWeb(view as unknown as HTMLElement, `${name}.png`, size, true);
  const uri = await capture(view, size);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share card' });
    return 'shared';
  }
  const access = await requestPermissionsAsync(true, ['photo']);
  if (!access.granted) throw new NoPhotoAccess();
  await Asset.create(uri);
  return 'saved';
}

/** Puts the card in the phone's photos, or downloads it on web. */
export async function saveImage(view: ComponentRef<typeof View>, name: string, size: CaptureSize = 'story'): Promise<void> {
  if (Platform.OS === 'web') {
    await shareOnWeb(view as unknown as HTMLElement, `${name}.png`, size, false);
    return;
  }
  const access = await requestPermissionsAsync(true, ['photo']);
  if (!access.granted) throw new NoPhotoAccess();
  await Asset.create(await capture(view, size));
}

async function shareOnWeb(card: HTMLElement, fileName: string, size: CaptureSize, preferShare: boolean): Promise<'shared' | 'saved'> {
  // Loaded only here. The browser draws the card itself, so the type and the body come out exactly as shown.
  const { toBlob } = await import('html-to-image');
  const options = { pixelRatio: size === 'story' ? OUT_WIDTH / CARD_WIDTH : 3 };
  // Safari draws the first copy before an embedded photo has loaded; only warm up when a photo is present.
  if (card.querySelector('img')) await toBlob(card, options);
  const png = await toBlob(card, options);
  if (!png) throw new Error('The card came out empty.');
  if (preferShare) {
    // On an iPhone a download lands in Files, not Photos. The share sheet has "Save Image" and the apps to post it to.
    const file = new File([png], fileName, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return 'shared';
      } catch (error) {
        // Closing the sheet isn't a failure. Safari refuses when making the picture took too long after the tap, so it's downloaded instead.
        if (error instanceof DOMException && error.name === 'AbortError') return 'shared';
        if (!(error instanceof DOMException && error.name === 'NotAllowedError')) throw error;
      }
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(png);
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  return 'saved';
}
