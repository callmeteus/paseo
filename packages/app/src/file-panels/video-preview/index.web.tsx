const videoStyle = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  height: "100%",
  objectFit: "contain",
  backgroundColor: "black",
} as const;

/** The browser's own player over the file's blob URL. It does not autoplay. */
export function VideoPreview({ url, testID }: { url: string; testID?: string }) {
  return (
    <video
      data-testid={testID}
      src={url}
      controls
      playsInline
      preload="metadata"
      style={videoStyle}
    />
  );
}
