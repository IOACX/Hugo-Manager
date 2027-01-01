# Hugo Manager

[简体中文](README.md)

Hugo Manager is a desktop editor for Hugo sites on Windows and macOS. Write Markdown, organize local images, configure themes and site icons, preview the site, and sync selected changes with Git.

## Install

| System | File | Instructions |
| --- | --- | --- |
| Windows x64 | `HugoManager-Windows-x64-Setup.exe` | Run the installer and open HugoManager from Start |
| macOS, Apple silicon | `HugoManager-macOS-arm64.zip` | Unzip and drag Hugo Manager.app into Applications |
| macOS, Intel | `HugoManager-macOS-x64.zip` | Unzip and drag Hugo Manager.app into Applications |

Check About This Mac to identify your processor. The default macOS builds have ad hoc signatures and lack Apple notarization. macOS may block them. The Windows installer is unsigned. Use builds from a trusted source.

The packages include Hugo Extended and Dart Sass. Install [Git](https://git-scm.com/downloads) separately for sync. If your blog is already on a remote server, clone the source repository first. Use `git clone --recurse-submodules <repository-url>` for themes installed as submodules.

## First steps

1. Choose **Open Blog Folder**. Select the root containing `hugo.toml` or an empty folder to create a site. Back up existing sites first. Edits change files on disk.
2. New blogs use the bundled [Kanso theme](https://github.com/IOACX/hugo-theme-kanso) and include Archives, Friends and About pages. For existing sites, select **Themes → Install built-in Kanso** to install offline, then preview and activate it manually. Existing themes are preserved. Under **Settings**, enter the title, URL and copyright, select an icon, and save. Check the preview to see which settings your theme uses.
3. Create a post under **Posts**, set the title and date, and save a Markdown draft. Imported images go into `static/images/`. Include them when syncing.
4. Preview the site locally to check formatting and links. Clear the draft flag and save when ready to publish.
5. Open **Sync**, configure the remote, and review the Git history and file differences. Select the changes to commit and push. Include `themes/kanso/`, `content/` and `hugo.toml` on the first push. Check deployment status with your hosting provider.

Enable **Convert to WebP** in the gallery or editor to save new local PNG, JPEG and AVIF imports as WebP at 82% quality. This includes pasted and dropped images. The setting defaults to off and is shared across both views. Originals, existing images, animations, GIF, ICO and WebP files stay unchanged.

## Publish date and last updated time

In **Post Settings → Publishing & Date**, the publish date is stored in `date`. **Set last updated time** starts unchecked for new posts. Enable it to start with the current time, choose a different time or click **Now**. Saving writes `lastmod` with the local UTC offset and leaves `date` unchanged. Editing the body does not refresh this timestamp.

Posts with an existing update time open with the box checked. Uncheck it and save to remove the field. Draft autosave also applies the change. Themes control how the date is displayed. By default, Kanso shows the update date only when it differs from the publication date.

## GitHub sync

- Open a Git repository at the site root. For GitHub, enter `alice/blog` and the actual target branch, such as `main`. The commit name and email identify the author.
- Use system credentials or SSH. Without a credential helper, choose the GitHub token option and open the token creation page. Limit the fine-grained token to the blog repository. Grant read/write access to Contents. Paste it into the personal access token field, check connectivity, and save. Keep tokens out of URLs, content and source control.
- After pushing, check the build on your hosting platform. Pushing to a public repository makes the source and images visible immediately.

## Build from source

Use Node.js 24 and npm. For development, install Hugo Extended and Dart Sass if your theme requires it. Run these commands from the project root.

```sh
npm ci
npm start
```

- `npm run build` checks types and writes the application to `dist/`.
- On Windows, install NSIS 3, put `makensis` on PATH and run `npm run make:win`.
- On macOS, install Xcode Command Line Tools and run `npm run make:mac` for both architectures.
- Packages appear in `out/`. Packaging downloads and verifies Electron, Hugo and Dart Sass. Set `HUGO_MANAGER_CACHE` to reuse a download directory. Complete [Developer ID signing and notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) before distributing macOS releases.

## Continuing development with AI

This directory builds independently. Read `package.json` and `src/contracts.ts` first. Start at `src/ui/main.tsx` and follow calls through `src/main/preload.ts` to handlers in `src/main/main.ts`. Markdown and YAML edits live in `src/main/posts.ts`. For dates, see `src/date-time.ts` and `src/ui/post-time.tsx`. The link dialog lives in `src/ui/link-picker-modal.tsx`. New sites use the theme in `src/main/kanso/`.

You can give an AI coding assistant the following prompt along with your requirements.

> Read the README, reproduce [problem], and implement [expected behavior]. Preserve existing edits and work in source files. Provide Simplified Chinese and English UI text. Keep Electron context isolation enabled and handle file operations in the main process. Verify with a temporary site and a local Git repository. Keep real credentials and live repositories out of the test. Report changed files, checks, results and limitations.

1. Use Node.js 24 and install dependencies with `npm ci`. Run `npm run build` and `npm start` after editing.
2. Create a site in an empty directory. Save and reopen a draft, checking Markdown, YAML comments and time zone offsets. Check that long titles and tags wrap, changing the update time leaves the publish date intact, and images stay inside the site.
3. Package for the target platform. Inspect filenames and application contents in `out/`. Exclude generated files, credentials and personal site data from the source repository.
