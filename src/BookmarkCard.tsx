import { useState } from "react";
import { ArrowUpRight, Link2 } from "lucide-react";
import type { Item } from "./model";

/**
 * Card shown for a pasted link that has no embed player. Before its Open
 * Graph preview arrives it is the plain hostname bookmark; once fetched,
 * the preview image leads the card with the page title and description.
 * A broken image URL drops back to the text-only card (and is reported via
 * onImageError so the board can forget the dead image for good).
 */
export function BookmarkCard({
  item,
  onImageError,
}: {
  item: Item;
  onImageError?: () => void;
}) {
  const [imageBroken, setImageBroken] = useState(false);
  const preview = item.preview;
  const image = preview?.image && !imageBroken ? preview.image : undefined;
  // The page title replaces the hostname the card was created with, but a
  // custom title the user gave the link always stays on top.
  const hostTitle = (() => {
    try {
      return new URL(item.src || "").hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  const title =
    preview?.title && item.text === hostTitle ? preview.title : item.text;
  // Known image dimensions let the card reserve the image's natural aspect
  // ratio (no layout shift, no squashed crop). Wide images cover the frame;
  // tall/portrait ones contain so faces and text are not cut off.
  const { imageWidth, imageHeight } = preview ?? {};
  const ratio =
    imageWidth && imageHeight ? imageWidth / imageHeight : undefined;
  const wide = ratio === undefined ? true : ratio >= 1.15;
  return (
    <div className={`bookmark${image ? " has-image" : ""}`}>
      {image && (
        <a
          className="bookmark-image-link"
          href={item.src}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${title}`}
        >
          <img
            className="bookmark-image"
            src={image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            width={imageWidth}
            height={imageHeight}
            style={{
              ...(imageWidth && imageHeight
                ? { aspectRatio: `${imageWidth} / ${imageHeight}` }
                : {}),
              objectFit: wide ? "cover" : "contain",
              maxHeight: wide ? 220 : 260,
            }}
            onError={() => {
              setImageBroken(true);
              onImageError?.();
            }}
          />
        </a>
      )}
      <div className="bookmark-body">
        {!image && <Link2 size={22} aria-hidden="true" />}
        <div className="bookmark-text">
          <strong>{title}</strong>
          {preview?.description && (
            <p className="bookmark-description">{preview.description}</p>
          )}
        </div>
        <a href={item.src} target="_blank" rel="noreferrer">
          Open link <ArrowUpRight size={14} />
        </a>
      </div>
    </div>
  );
}
