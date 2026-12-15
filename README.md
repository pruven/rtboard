# rtboard

An independently implemented canvas app closely matching [crboard's](https://github.com/newomp4/crboard) minimal interface and core workflows. Uses React, TypeScript, Vite, and Bun. The reference was inspected visually and through its public interface; its source was not cloned or copied.

## Run

```sh
bun install
bun run dev
```

Open the URL Vite prints. `bun run build` produces `dist/` for any static host; `bun run preview` serves that production build.

## Canvas

- A board library, compact header, full-screen dotted canvas, six-tool bottom toolbar, and light/dark themes.
- Recently opened boards (up to eight) are listed in the library's Recent section, stored locally in your browser.
- Select (V) moves and selects elements. Hand (H) pans the canvas. Hold the middle mouse button and drag to temporarily pan from any tool; releasing restores that tool. Space + drag also temporarily pans.
- Interactive embeds receive their own mouse events. Middle-drag an embed's footer or selection border to pan, or choose Hand mode to pan over the player itself.
- Text, freehand drawings, rectangles, ellipses, sticky notes, and arrow connectors. Draw shapes by dragging; double-click text or a note to edit it.
- Connectors offer Straight, Curved, and Elbow routes. Start and release near elements to snap to their edges; attached connectors follow elements as they move or resize. Select a connector to change its route or drag either endpoint to another element.
- Each snapped endpoint stays attached independently, even when the other end is free. Existing standalone connectors also have endpoint handles for attaching or detaching them.
- Choose One end, Both ends, or None for connector arrowheads. The setting applies to attached connectors and standalone connectors and is preserved in exports.
- Font size, bold, italic, alignment, fill colors, border colors, and stroke widths.
- Drag selection, Shift-click selection, group movement, duplication, layer order, resizing, arrow-key nudging, undo, and redo. Shift-resize preserves aspect ratio.
- Align two or more selected elements by their left, center, or right edges and top, middle, or bottom edges, and distribute three or more evenly by their centers, from the Arrange row in the properties panel.
- Drag selected elements by their body or selection border. Drag the space between selected elements to move the group. Selected media can be dragged too; click Interact or double-click it to use playback controls, then grab its border to move it again.
- Paste links or text, or drag in media. Import lists of links from File. Image, video, and audio files up to 40 MB each are supported.
- Right-click a selected image and choose Crop image to crop, straighten, rotate, flip, zoom, or reset it. Apply crop saves the result; Cancel keeps the original. Crops support undo and redo.
- Inline YouTube, Instagram, TikTok, X/Twitter, Vimeo, Spotify, Reddit, Loom, and CodePen embeds. Direct video/audio URLs use native media controls. Other URLs become bookmarks.
- Instagram cards initialize through Instagram's official embed script, including in HTML exports. Public reels can play inline when Instagram permits it; use the card's open link if a reel requires Instagram or sign-in.
- Search text, notes, titles, and media names with Ctrl/Cmd F.
- Right-click the canvas for insertion and selection actions. Double-click a tool to keep it active.

## Files and sharing

- File → Save as .rtboard creates a portable editable backup with attached media.
- File → Import Markdown accepts pasted text or `.md` / `.markdown` files. Headings, paragraphs, nested ordered/unordered lists, and task lists become editable notes connected by hierarchy. Code blocks and inline Markdown stay as plain text; HTML is never executed. You can also drop Markdown files onto the canvas. Imports are limited to 1 MB and 500 notes, preserve existing items, and can be undone in one step.
- File → Open imports `.rtboard`, JSON, or rtboard's exported HTML files. The `.crboard` format is not supported.
- Export shareable HTML packages media, drawings, shapes, connectors, and a standalone pan/zoom viewer. Supported embeds remain playable online. The same HTML file can be imported back into rtboard for editing.
- Copy share link embeds compressed board data in the URL fragment. Large boards should use HTML export instead; links are limited to 120,000 encoded characters.
- Export PNG renders the full board at up to 2× resolution, subject to canvas memory limits. Interactive embeds, video, and audio appear as labeled media tiles in the static PNG.
- Auto-backup writes a board file to a chosen directory immediately, then every ten minutes while the app remains open. This requires a browser with `showDirectoryPicker` support, and folder access must be selected again after reopening the app.

Boards are saved locally in IndexedDB, with a localStorage fallback. Existing localStorage boards are migrated on load. No account, backend, cloud sync, or collaboration is required. Clearing site data removes local boards; keep exported backups. If the same boards are open in two tabs of this browser and BroadcastChannel is supported, a save in one tab reloads the other when it has no unsaved changes; if it does, autosave pauses there behind a warning until you reload the other tab's version or keep your changes (which then save over it). Browsers without BroadcastChannel retain single-tab behavior. Embedded providers receive requests when their frames load and may restrict playback, require sign-in, or block embedding.

## Shortcuts

| Action                                    | Shortcut                      |
| ----------------------------------------- | ----------------------------- |
| Select / Text / Draw / Connector / Shapes | V / T / P / C / S             |
| Hand                                      | H                             |
| Temporary Hand mode                       | Middle mouse + drag           |
| Sticky note                               | N                             |
| Pan from any tool                         | Space + drag                  |
| Select all                                | Ctrl/Cmd A                    |
| Undo / redo                               | Ctrl/Cmd Z / Shift Ctrl/Cmd Z |
| Duplicate                                 | Ctrl/Cmd D                    |
| Copy selection / paste                    | Ctrl/Cmd C / V                |
| Save board                                | Ctrl/Cmd S                    |
| Print/PDF handout (one slide per page)    | Ctrl/Cmd P                    |
| Find                                      | Ctrl/Cmd F                    |
| Reset to 100% / fit content               | Ctrl/Cmd 0 / 1                |
| Nudge / nudge by ten                      | Arrows / Shift + arrows       |
| Delete                                    | Delete / Backspace            |
| Cancel                                    | Escape                        |
| Shortcuts dialog                          | ?                             |

Scroll to pan, Ctrl/Cmd + scroll or pinch to zoom. Zoom buttons are also available. Double-click a connector to remove it.

## Verification

```sh
bun run test
bun run build
```

Tests cover the board workflow, selection, group duplication, keyboard controls, shapes, locking, search, persistence, media URL handling, safe import/export, HTML round-trips, and compressed share links.

The interface uses a locally served Geist font under its included OFL license. Older starter photographs remain available locally to preserve previously saved boards; they are from Unsplash.

## Frames and presentation

Open **Frames** on the canvas and choose **Add frame**, or select content and choose **Frame selection**. Each frame is a slide. Rename and reorder slides in the Frames panel; click a slide number to find it on the canvas. Drag a frame's label to move it with all fully contained items, and use its bottom-right handle to resize its boundaries. Deleting a frame keeps its contents.

Choose **Present** to enter browser fullscreen and show the frames in slide order. If fullscreen is unavailable, the presentation stays in the current window. Use the on-screen controls, arrow keys, Page Up / Page Down, or Space to navigate; Home and End jump to the first and last slides. Press Escape or **Exit** to return to your previous canvas view. Canvas editing is paused during presentation. Frames are saved with the board and preserved in portable files.

Choose **Print** next to Present (or File → Print / PDF handout, or Ctrl/Cmd P) to print a handout with one slide per page, in frame order, each headed with its slide number and title and footed with the board name and date. This opens the browser print dialog — choose “Save as PDF” there for a PDF file; pages default to A4 landscape in your current color theme (light or dark), and each slide is scaled to fit the printable area, looking just like it does on screen. Everything is generated locally in your browser. Interactive embeds, video, and audio print as labeled tiles showing their title and URL when available; locally attached media is labeled “Media attachment,” as in PNG exports; content outside every frame is left out.
