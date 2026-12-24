# Bionic — focus reading

Bionic makes the first part of every word bold. Your eyes hop from anchor to anchor while your brain fills in the rest. It works on:

- **Web pages, blogs, articles and X/Twitter**: text turns bionic as you scroll, including new posts that load in.
- **PDFs** (papers, textbooks, lecture notes): reflowed into one calm column, with two-column papers put back in order, headers and page numbers removed, and words split across lines joined again.
- **iPhone and iPad**: in Safari, plus a web Reader for PDFs.

Everything runs on your own device, and the text you read is never uploaded. The only outside downloads are the Reader's fonts (Google Fonts) and, in the web Reader, pdf.js (jsDelivr).

This is an independent project, not affiliated with Bionic Reading®.

---

## 1. Install on Chrome, Arc, Brave or Edge (5 minutes)

First get the files: click **Code → Download ZIP** on GitHub and unzip it, or clone the repo. Then:

1. Open `chrome://extensions` (in Arc: `arc://extensions`; in Edge: `edge://extensions`).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder inside this project.
4. Pin it: click the puzzle-piece icon in the toolbar, then the pin next to **Bionic**.
5. **For PDFs saved on your Mac**: on the extensions page, click **Details** under Bionic and turn on **Allow access to file URLs**.

Done. Open any article and the text is already bionic.

> Keep the project folder where it is. Chrome loads the extension from it, so moving or deleting the folder removes the extension.

### Everyday use

| You want to… | Do this |
|---|---|
| Turn bionic text on/off everywhere | Click the toolbar icon, then use the top switch. Or press **⌥⇧B** |
| Turn it off on one site | Toolbar icon, then the **On *site name*** switch |
| Read a messy page calmly | **⌥⇧D** opens it in the clean Reader |
| Read a PDF | Open it in the browser and click **Read as bionic text** at the bottom left |
| Read a PDF from your Mac (Preview, Finder) | Drag it onto a Chrome window, or open the Reader and press **o** |
| Change how bold it is | Toolbar icon, then the **Bold amount** and **Fade rest** sliders |

To have every PDF skip the browser's viewer and open straight in the Reader, tick **Always open PDFs as bionic text** in the toolbar menu. The Reader always has an **Original PDF ↗** link back.

### Focus aids (all optional, try each for a day)

- **Reading ruler** (**⌥⇧R**, or **r** in the Reader): dims everything above and below the line you're on.
- **Paragraph spotlight** (**⌥⇧F**, or **f** in the Reader): fades every paragraph except the current one. **⌥↓ / ⌥↑** (or **j / k** in the Reader) step to the next or previous paragraph.
- **Time left** (on by default): a small "6 min left" pill and a progress bar on long reads. A finish line makes it easier to start.

### Reader keys

| Key | Action | Key | Action |
|---|---|---|---|
| **j / k** | Next / previous paragraph | **[ / ]** | Less / more bold |
| **b** | Bionic on/off | **+ / −** | Bigger / smaller text |
| **r** | Reading ruler | **t** | Table of contents |
| **f** | Paragraph spotlight | **o** | Open a PDF or paste text |
| **Esc** | Close panels | | |

Under **Aa** in the Reader you can choose a theme (Light, Warm, Dark), a font (**Hyperlegible** is Atkinson Hyperlegible, made for low-vision readers and liked by many people with dyslexia), text size, line spacing, line length and letter spacing. The Reader remembers where you stopped in each PDF.

To change the keyboard shortcuts, go to `chrome://extensions/shortcuts`.

---

## 2. iPhone and iPad

### Safari web pages: the Userscripts app (best option)

1. Install **Userscripts** (free, by quoid) from the App Store.
2. Go to **Settings → Apps → Safari → Extensions → Userscripts**. Turn it on and set **All Websites** to **Allow**.
3. Open the Userscripts app and choose a folder for scripts (for example `iCloud Drive/Userscripts`).
4. Put `ios/bionic.user.js` from this project into that folder: save it to iCloud Drive from your Mac, or AirDrop it to your phone.
5. Open any article in Safari. The text is bionic, and a small **Bi** button at the bottom left turns it off for that site.

### Safari web pages: the bookmarklet (no app needed)

1. In Safari, bookmark any page.
2. Edit the bookmark and replace its address with the whole text of `ios/bookmarklet.txt`. To get the text onto your phone, paste it into a note on your Mac and open that note on the phone.
3. On any article, tap the address bar and pick the bookmark. Tap it again to turn bionic off.

### PDFs on iPhone and iPad: the web Reader

The web Reader is a plain static site. Run `node tools/build.mjs`, put the `dist/web` folder on any static host, and open that address on your phone. Then:

- Tap **Open** and pick a PDF from Files, or paste any text.
- Tap **Share → Add to Home Screen** so it opens like an app.

It is the same Reader as on the Mac, with the same keys on an iPad keyboard. Its settings and recent files stay on each device.

---

## Good to know

- **Scanned PDFs** (photos of pages) contain no text to work with. Run OCR first (for example **Scan Text** in the Files app, or Acrobat), then open the result.
- **Equations, figures and tables** stay in the original. Tap **View page** beside any page to see it as printed.
- **Chinese, Japanese and Korean text** is left as it is; bolding word starts doesn't apply. The web Reader may also fail to read text from some PDFs in those languages; the Chrome extension handles them.
- **Code, text boxes, menus and anything you're typing in** are never changed.

### An honest note on bionic reading

Studies of bionic reading so far are mixed. On average it doesn't make people read faster, but many readers, especially those with ADHD, say it helps them stay on the line and keep going. Treat it as an experiment:

- Try **Bold amount** at 2, 3 and 4 for a few days each.
- If the bold starts to feel noisy, lower **Bold amount**, or set **Bold** to **every 2nd** word.
- If your eyes still slide past the bold starts, drag **Fade rest** left. It greys the rest of each word so the starts stand out more.
- Some days the **ruler** or **spotlight** helps more than the bold. Use whatever keeps you reading.

---

## For tinkering

```
extension/          the Chrome extension (load this folder)
  core/             bionic engine, settings, article extraction
  content/          the script that runs on web pages
  reader/           the Reader page and the PDF reflow engine
  lib/pdfjs/        Mozilla pdf.js 6.5.438 (Apache-2.0)
ios/                userscript and bookmarklet (generated)
dist/web/           the web Reader (generated by the build, not in the repo)
tools/              build script, PDF reflow test, test fixtures
```

After changing anything in `extension/`, rebuild the iPhone files and the web Reader:

```bash
node tools/build.mjs
```

Then click the reload arrow on Bionic's card in `chrome://extensions`.

To check how a PDF gets reflowed without a browser:

```bash
PDFJS_DIR=/path/to/pdfjs-dist node tools/test-reflow.mjs paper.pdf 1 3
```

## License

[MIT](LICENSE). The bundled pdf.js in `extension/lib/pdfjs/` keeps its own license (Apache-2.0), and the fonts, character maps and decoders inside it have their license files alongside them.
