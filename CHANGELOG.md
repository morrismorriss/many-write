# Changelog

What's new in Many Write, newest version first.

## [Unreleased]

## [0.16.0] - 2027-01-01

### Added

- **Print…** now asks whether to print everything or only the open scene or chapter. For a zine, it tells you which edge to flip the paper on. It is in the Export menu too, and if printing fails it offers a PDF instead.
- **Save as…** in the File menu (Ctrl+Shift+S, or ⇧⌘S on a Mac) copies the whole project under a new name and opens the copy. The original stays as it was, and a button in the message takes you back to it.
- Right-click a scene or chapter in the binder and choose **Save a copy…** to put a copy right below it.
- Type `/symbol`, `/greek` or `/accent` to pick a Greek letter, an accented letter or a sign such as —, €, ° or © by name. It works in every format, and in titles and names too (so does `/emoji`). Arrow keys move around the picker.
- Click a scene break to choose how it looks: asterisks, stars, a line, hearts or your own picture. Articles, essays and documents have the same choices as books. The choice applies to the whole project.
- **New from template…** asks for a project name before anything is made. It starts with the template's name, and says so if a name can't be used or is already taken.
- If part of the window stops working, the rest keeps going. Many Write saves what you typed first, then tells you what happened and whether everything is saved. You can try again, go back to your projects, or copy the error details to report the problem. The details hold none of your writing and no folder names, and nothing is sent anywhere.

### Fixed

- Words typed while you switch projects, close a project or quit are no longer lost. Typing at that moment could also bring up a "Close without saving?" question when nothing was wrong.
- Greek letters, arrows and other signs that a script or zine font lacks are now drawn in one matching font. In scripts they are as wide as the other letters, so they don't change where lines break.
- Your own scene break picture is now used in Word files and e-books too, which used to show asterisks. If the picture's file is missing, you get asterisks instead of a preview that stops working.
- A divider in a document is now a line in Word files and e-books, as on the page. It used to become asterisks.
- Enter on a heading now always leads to text, never to a second heading. At the end of a heading it starts a normal line. In the middle, the second half becomes text. At the start, it opens an empty line of text above. This also fixes Heading 1 in books and articles, where every Enter made another heading.

### Security

- Many Write now only reads and saves files and folders you have chosen, not anything on your computer. Your projects folder and the projects in your Recent list keep opening as before. If you type a new folder into a "Save in" box, or open an older project from somewhere else, you are asked once and the answer is remembered. Shortcut links (symlinks) inside a project that lead out of it are no longer followed.

## [0.15.2] - 2027-01-01

### Fixed

- The desktop app asks "are you sure?" again, in a small popup that waits for your answer, before it moves something to the trash, deletes a theme, leaves production mode, or closes with changes that could not be saved. It used to go ahead without asking.

## [0.15.1] - 2027-01-01

### Added

- A **Print** button above the preview, and **Print…** in the File menu.
- Group chats: text messages in books, articles and documents can show who sent each one. Click **Name** beside a text (or press Shift+Tab in it). The next text keeps the same name.

### Changed

- The File menu is shorter: **New document…** and **Open document…** are gone from it. **Open document…** is still on the start screen, and New project has a Document format.

### Fixed

- Printing (⌘P, or Ctrl+P) now prints your typeset pages. It used to print a picture of the app window.

## [0.15.0] - 2027-01-01

### Added

- Undo and redo for the whole project, with buttons in the top bar. They cover typing, zine pages, and adding, deleting, renaming, moving and archiving items in the binder. The history lasts until you close the project, and clears if a file changes outside the app.

### Changed

- Each release on GitHub now lists what changed in that version.
- Every change is now checked by more automatic code checks. Nothing in the app looks or works differently.

### Fixed

- Linux: a workaround for the blank or flickering window on computers with NVIDIA graphics. The README says how to turn it off.
- Notes typed while the app was saving or checking the notes file could be lost. The same could happen to a scene when another device changed the project, or while you were choosing between two versions.
- A failed save of your notes now shows a message instead of passing silently.
- Importing a document never writes over files in a folder that already has the same name.
- If `goals.json` or `production.json` is damaged, a copy goes to `.trash` before a new one is written.
- Today's word count is saved when you close a project.
- Underlining now survives reopening when it ends in punctuation, covers part of a word or has accented letters. So do bold and italic side by side.
- A line break (Shift+Enter) in a heading or list item no longer splits it in two when you reopen the file. In scene headings, transitions and picture captions it becomes a space.
- Text between two dividers at the top of a document no longer disappears.
- Lists and tables from other apps keep their lines in books, essays and articles.
- Character names that start with a symbol, like "#1 FAN", stay character names.
- Find and replace no longer removes footnotes.
- Fountain import keeps an opening "FADE IN:" and leaves out page-break marks.
- Text files from older programs keep their accents and curly quotes. They are saved as UTF-8.
- Two items with the same name can be deleted one right after the other.

## [0.14.0] - 2026-12-26

### Added

- Emoji in every format: type `/emoji` in scripts, prose, poems, notes or a zine text box, search by name and put one at the cursor. They look the same on screen and in PDF, Word and EPUB exports.
- Import a PDF into a zine. Each page is placed as a full-page picture, so its fonts, layout and pictures are kept. Scans and picture-only PDFs work too.
- Import Word, RTF, Markdown, Final Draft and Fountain files into a zine, as one text box you can move.

## [0.13.6] - 2026-12-23

### Added

- Start a project from a writing template: import a template `.zip`. Its guidance notes show above the editor and stay out of the preview, exports and word counts.

## [0.13.5] - 2026-12-23

### Added

- A Chapters page for the front matter of books. The list updates itself and links to each chapter in PDF and EPUB exports.

## [0.13.4] - 2026-12-17

### Fixed

- When characters speak at once, a new character added with Enter now stays in the same column, along with their dialogue.

## [0.13.3] - 2026-12-17

### Changed

- When characters speak at once, Enter after a speech opens the next character's name in the same column, with the list of names ready. Shift-Enter adds another line to the same speech.

## [0.13.2] - 2026-12-15

### Changed

- New app icon, matching Many Apply and Many Produce.

## [0.13.1] - 2026-12-15

### Fixed

- Zines: words no longer show twice after you finish typing in a text box.

## [0.13.0] - 2026-12-15

### Added

- Zines: drag text and pictures anywhere on the page, then print on US letter paper to cut and fold. Choose cut in half, fold only, or a one-sheet mini zine.
- Zine text can be bold, italic or underlined word by word, in seven free fonts.

### Fixed

- Text that is both bold and italic no longer comes back with stray asterisks, in every format.

## [0.12.2] - 2026-12-15

### Fixed

- Characters speaking at once are kept together on one page, so a name is never left behind at the bottom.

## [0.12.1] - 2026-12-15

### Changed

- When characters speak at once, Enter after a speech continues in the same column, and Enter on the empty line goes back to a normal, full-width character line.

### Fixed

- Choosing a name from the list keeps its dialogue in the right column.
- `/simultaneous` on an empty character line now works.
- Enter on an empty line among characters speaking at once no longer splits them up or leaves `()` behind.

## [0.12.0] - 2026-12-14

### Added

- The home screen shows where new projects are saved and lets you change it. You can move the whole projects folder or a single project. Moving never overwrites anything.

### Fixed

- Underlining no longer runs under the spaces at either end of the underlined words, in the editor, preview and exports.

## [0.11.1] - 2026-11-26

### Fixed

- The production report's tabs no longer shrink to almost nothing in a short window.

## [0.11.0] - 2026-11-26

### Added

- Production report for stage plays and screenplays: scenes with their length in eighths of a page, the cast, locations, and a plot of who is in each scene. Export it as a PDF or CSV.

## [0.10.6] - 2026-11-25

Includes 0.10.4 and 0.10.5, which were not released on their own.

### Added

- Table read PDFs: one copy per character with their lines highlighted, for stage plays, play collections and screenplays.
- Type your own title page in every format. It is used in the preview and in every export.
- Press Tab on a title page to put credits or contact details side by side in columns.

## [0.10.3] - 2026-11-24

### Changed

- Removed the grip for dragging a character's name. Use `/simultaneous`, or type `^` after a name, to make characters speak at once.

## [0.10.2] - 2026-11-24

### Fixed

- Deleting one of the characters speaking at once closes the gap: the others spread out evenly, and one left alone goes back to full width.

## [0.10.1] - 2026-11-24

### Changed

- Drag a name onto the middle of another to make them speak at once, or onto its edge to move it.

### Fixed

- Characters speaking at once no longer print on top of each other.
- Two sets of characters speaking at once, one after the other, are no longer joined into one.

## [0.10.0] - 2026-11-24

### Added

- Two to six characters can speak at once, side by side, in stage plays, screenplays and play collections. Type `/simultaneous`, or `^` after a name.

## [0.9.0] - 2026-11-23

### Added

- Songs for musicals: type `/song` in a stage play or screenplay for a song title and lyrics. They are kept in every script import and export.

## [0.8.0] - 2026-11-22

### Added

- Chicago notes and bibliography style for essays, with footnotes or endnotes. Older Chicago author–date essays open and print as before.
- Type `/note` for a note that isn't a citation, and click a note's number to edit it.
- Find a source in Zotero 7 when it is running on the same computer.
- Word exports have real footnotes and endnotes, and EPUB exports have linked endnotes.

## [0.7.4] - 2026-11-18

### Added

- Lists inside lists: Enter on an empty item moves it in a level, and Backspace at the start brings it back out.
- Export only some pages of a PDF, such as `1-3, 7, 10-`.

## [0.7.3] - 2026-11-18

### Fixed

- A project with a badly written picture path now opens instead of failing.
- If renaming a file fails, the binder keeps the name that exists and warns you.
- A damaged PDF no longer causes an error partway through importing.

### Security

- A tampered project file can no longer point the app at files outside the project.

## [0.7.2] - 2026-11-17

### Fixed

- Front matter in scripts, such as a cast list, is no longer numbered as page 1.

## [0.7.1] - 2026-11-17

### Fixed

- Documents have a page number at the top right of every page.
- The first script page after the title page now shows its number.
- Word exports have page numbers that match the PDF, and a script's title page is a page of its own.

## [0.7.0] - 2026-11-17

### Added

- Split a book chapter into sections that run on under one chapter heading.
- `/cite` adds a citation in MLA or Chicago style, adds the source to Works Cited or Bibliography, and remembers it for next time.
- More binder icons: monster, octopus, and checked and unchecked boxes.

### Changed

- Screenplays, essays, articles and book sections run on from one file to the next. Stage plays, poems, play collections and documents start each one on a new page.

## [0.6.0] - 2026-11-16

### Added

- Select several items in the binder with Cmd/Ctrl-click or Shift-click, then drag, archive or trash them together.
- Click a binder icon to choose a different one.
- A subtitle for the title page, in the preview and in Word, EPUB and Final Draft exports.

### Changed

- Front and back matter pages no longer print their binder titles, except Works Cited and Bibliography.

## [0.5.0] - 2026-11-16

### Added

- Play collections: several plays in one project, each with its own title page, front matter and acts. Import a script straight into a play.
- (CONT'D), (V.O.), (O.S.) and (O.C.) are offered after a character's name, and (CONT'D) can be added for you.
- Open projects in more than one window.
- Web addresses can be clicked in the editor and in PDFs.
- Different binder icons for scenes, chapters, poems, characters, research and plays.
- A way to support Many Write from the File menu, with an occasional reminder you can turn off.

### Changed

- Each scene starts on a new page. You can turn this off in project settings.
- Blank lines are kept on the page and in Word and EPUB exports.
- New pages start empty, with grey hint text instead of sample writing.

### Fixed

- Side panels are readable with any custom sidebar color.
- The grey "List" hint no longer sits behind the bullet.
- In production mode, an empty front matter page no longer makes page 1 print as "1A".
- The name you are typing no longer counts as a character you've already used.

## [0.4.1] - 2026-11-16

### Changed

- Removed Scrivener import for now. It was unreliable on real projects.
- The app asks before closing if any changes failed to save.

### Fixed

- Menus and panels no longer get cut off, and scroll when they are taller than the window.
- The top bar no longer overlaps itself in a narrow window.

### Security

- A shared or edited project can no longer read, overwrite or move files outside its own folder.

## [0.4.0] - 2026-11-16

Includes 0.3, which was not released on its own.

### Added

- Document format: a plain document with headings, lists, to-dos, quotes and callouts.
- Essay format in MLA or Chicago style, with Works Cited and Bibliography pages.
- Text-message bubbles in books, articles and documents.
- Scene breaks in books can be asterisks, a line, three hearts or your own picture.
- A copyright page with clauses to tick.
- Custom themes can have a background picture.
- An Archive button beside the trash can.
- Character pages start with name, age and about.

### Changed

- Export has moved beside the preview, and is also in the File menu.
- Book chapter titles are centered.
- A theme's side-panel color now covers both the binder and the preview.
- Goals follow your computer's calendar week, and no longer show today's count.
- The Pomodoro timer has a tomato icon and a cheerful bell.
- The window opens larger and centered.

### Fixed

- Drag and drop in the binder works.
- Scene breaks stay visible in the editor when the cursor is elsewhere.

## [0.2.0] - 2026-11-16

### Added

- Production mode: lock page numbers, mark changed lines, and keep each replaced page in the Archive.
- Open and edit a single `.md`, `.txt` or `.fountain` file without making a project.
- Import Word, Final Draft, Fountain, PDF, RTF and Scrivener files. The original is never changed.
- A list of character names while you type, and a `/` menu of blocks in every editor.
- Notes, character and research pages with lists, to-dos, callouts, dividers and pictures.
- Find and replace in one document, the whole script or everything.
- Words and pages for each scene, writing goals and a Pomodoro timer.
- Front matter, back matter and archive sections in the binder.
- A File menu, and spell check you can turn on or off.

### Changed

- New scenes are added next to the one you have selected.
- The top bar is simpler. Word and page counts have moved to their own panel.

### Fixed

- Top-bar menus are no longer cut off.

### Security

- Damaged or malicious Word and Scrivener files are refused instead of crashing the app or reaching other files.

## [0.1.0] - 2026-11-16

### Added

- First version: write stage plays, screenplays, poems, books and articles as plain markdown files in a folder you own, saved automatically.
- A live preview of the real pages, with no orphan lines.
- Light, dark and pink themes, and a theme builder.
- Export to PDF, Word, EPUB, Final Draft and Fountain.
