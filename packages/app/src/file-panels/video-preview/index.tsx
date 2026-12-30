import { DocumentFrame } from "../document-frame";

/**
 * Native has no video module, so the file URL opens in the platform's document viewer: iOS plays
 * it inline; Android's WebView cannot, and the frame says so.
 */
export function VideoPreview({ url, testID }: { url: string; testID?: string }) {
  return <DocumentFrame url={url} testID={testID} />;
}
