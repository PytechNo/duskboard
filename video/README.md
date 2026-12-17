# Duskboard product videos

The videos share the app's React views, Geist, task cards and logo. The production site serves only the silent loops and their posters from `public/media/`. Remotion and the audio files stay out of the client bundle.

## Where files live

| What | Where | In Git |
| --- | --- | --- |
| Compositions, scenes, captions, timing, render scripts, the music score and these notes | `video/` | Yes |
| Web loops and posters served by the site | `public/media/` | Yes |
| Masters, films, teasers, README clip, subtitles, narration guide and stills | The output folder: `VIDEO_OUT`, or `out/video/` by default | No |
| Phone clips that Studio and the renders read | `out/video/clips/`, always local | No |
| Music stems and the voice-over recording | `video/assets/private/` | No |

To keep heavy exports on another disk, such as a NAS, put `VIDEO_OUT=<folder>` in a `.env` file at the repository root. The render scripts load it, create the folder and fail if the disk is not mounted. Keep a copy of `voice.wav` somewhere safe once it is recorded, because Git does not hold it.

## Videos

| Video | Source | Command | Output | Where to use it |
| --- | --- | --- | --- | --- |
| Desktop loop · 1920 × 1200 · 15 s | `HeroDesktop` in `Hero.tsx` | `npm run video:desktop` | `public/media/hero-desktop-v1.{h264,av1}.mp4` and `.webp`. The output folder gets `hero-desktop-master.mp4`. | Landing page from 768 px wide. The page also offers AV1. |
| README clip · 1280 × 800 · 15 s | Desktop loop master | `npm run video:desktop` | `duskboard-readme.mp4` | Attach in the GitHub README editor for inline playback. |
| Mobile loop · 1080 × 1350 · 12 s | `HeroPhone` in `Hero.tsx` | `npm run video:phone` | `public/media/hero-phone-v1.{h264,av1}.mp4` and `.webp`. The output folder gets `hero-phone-master.mp4`. | Landing page below 768 px. Both loops are silent and have first-frame WebP posters. |
| Launch film · 1920 × 1080 · 48 s | `Film.tsx`, `timing.ts`, `captions.ts`, `plan.ts` | `npm run video:film` | `duskboard-film.mp4`, `masters/duskboard-film.mp4`, `duskboard-film.srt`, `narration.txt`, `ph-1.png` to `ph-5.png` | YouTube, Product Hunt and X. Link the uploaded film from the GitHub README and the Show HN first comment. Add the SRT as a caption track. Use the five PNGs as the Product Hunt gallery. |
| Vertical teaser · 1080 × 1920 · 15 s | `TeaserTall` in `Teasers.tsx`, `tall` in `captions.ts` | `npm run video:tall` | `duskboard-teaser-9x16.mp4`, `masters/duskboard-teaser-9x16.mp4` | Reels, Shorts, TikTok, Threads and Bluesky. |
| Feed teaser · 1080 × 1350 · 30 s | `TeaserFeed` in `Teasers.tsx`, `feed` in `captions.ts` | `npm run video:feed` | `duskboard-teaser-4x5.mp4`, `masters/duskboard-teaser-4x5.mp4` | LinkedIn, mobile X, Reddit and Instagram feed. |

Shared pieces live in `scenes/`, `video.css`, `film.css` and `teasers.css`. The [checks](QA.md) record what was verified and what remains.

## Preview and render

Use the repository's npm installation and a local FFmpeg build with libx264, libsvtav1, libwebp and AAC. Run these commands at the repository root.

| Command | Result |
| --- | --- |
| `npm run video:music` | Synthesizes the 48-, 15- and 30-second music stems into `video/assets/private/`. Pass other lengths with `npm run video:music -- 75`. |
| `npm run video:clips` | Renders the two 390 × 844 phone timelines at 3× into `out/video/clips/`. Run this before the first Studio preview and after changing phone scenes. |
| `npm run video` | Opens Remotion Studio. Preview the picture here. Audio is mixed during export. |
| `npm run video:desktop` | Creates the 15-second desktop master, AV1, H.264, WebP and README clip. |
| `npm run video:phone` | Creates the 12-second mobile master, AV1, H.264 and WebP. |
| `npm run video:film` | Renders the 48-second launch film, mixes audio, and writes the SRT, narration guide and five gallery stills. |
| `npm run video:tall` / `npm run video:feed` | Renders and mixes the 15-second vertical or 30-second feed cut. |
| `npm run video:mix` | Reuses the silent film master and replaces the mix, SRT, narration guide and stills. |
| `npm run video:all` | Rebuilds all clips and exports in order. |

The scripts use 30 fps and scale each composition to its output resolution. They render missing phone clips automatically. Only the clips directory is exposed to Studio. The render scripts need no running app server.

## Recording and mixing

Use `narration.txt` in the output folder as the recording guide. Read the 119 words conversationally at about 150 words per minute, leaving the final 0.6 seconds for music. For manual editing, start with the clean picture at `masters/duskboard-film.mp4` in the output folder and the matching music at `video/assets/private/music-48.wav`. The picture already includes captions. The SRT comes from the same cues in `video/captions.ts`.

For an automatic mix, put a time-aligned recording in `video/assets/private/voice.wav` and run `npm run video:mix`. This lowers the music by 12 dB before combining the tracks and normalizing the result. Listen back to the balance before posting. Without a voice file, the mix contains music only.

Sound exports use `music-48.wav`, `music-15.wav` and `music-30.wav`, synthesized by `video/score.mjs` at 48 kHz and 100 BPM. The stems are ignored by Git. Run `npm run video:music` in a fresh clone to recreate them.

## Release checks

- Run `npm run build`, `npm test` and `npm run test:browser`. Check both breakpoints, reduced motion, playback refusal, keyboard controls and the live demo.
- When replacing published loops, increment the filename version in `video/encode.ts`, `src/Landing.tsx`, tests and the README. The site serves these files with a one-year immutable cache.
- Check the phone cut on iOS and Android, including Low Power Mode on iOS. Check the 9:16 text against the actual posting overlays before publication.
- The trial destination is [board.duskboard.app/#signup](https://board.duskboard.app/#signup). Link uploaded films to the trial in the post or description.
