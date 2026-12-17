# Duskboard motion checks

## Local verification

- [x] The original 75-second cut is kept in the output folder under `original-75s/`. The revised 48-second cut has a new arrangement of the original music, captions and a script for the owner's voice-over. The landing page and trial URLs are unchanged.
- [x] Remotion Studio started locally. The renderer loaded Geist and the app's board, list, calendar, sidebar, logo and task cards.
- [x] Each silent loop dissolves to its opening state over 15 frames. FFmpeg found no black frames. The first and last frames of all four web encodes differ by less than 0.5 out of 255 in mean absolute luma at 480 px wide.
- [x] The 1920 × 1200 loop runs for 450 frames and the 1080 × 1350 loop for 360. H.264 sizes are 1,650,295 and 622,244 bytes. AV1 sizes are 1,362,864 and 505,875 bytes. All cuts use 30 fps and fast start. The 1280 × 800 README clip is silent and 744,850 bytes.
- [x] Desktop and mobile viewport tests played AV1 in Chrome and Firefox and H.264 in Playwright WebKit on Windows. Mouse, keyboard and emulated touch controls worked. The landing tests also cover playback refusal, savings preferences, manual pause, visibility, switching sources and the live demo.
- [x] The desktop layout was reviewed at 1440 px and the phone layout at 390 px. The 9:16 composition reserves 69 px on the left, 144 px on the right, 273 px above and 678 px below for app overlays.
- [x] Mobile Lighthouse 13.9.0 on localhost, medians of three runs per build. Performance was 76 before and 81 after. Largest contentful paint was 3.798 s before and 3.781 s after. These are lab measurements. The LCP difference is small compared with run-to-run variation.
- [x] GET, HEAD, 206 ranges, invalid ranges, cache headers and path rejection passed. The production and seeded builds include all six separate media assets.
- [x] The build and 59 unit and server tests passed. The earlier browser and Electron run passed all 33 tests with two workers. The film recut leaves the page and the two web loops unchanged.
- [x] The film has 1,440 frames. The two teasers have 450 and 900. All use H.264 High and 48 kHz AAC. Film loudness was −14.00 LUFS with −2.14 dBTP, vertical −14.00 with −2.83 and feed −14.01 with −2.52. Source audio is Git-ignored.
- [x] All 16 SRT cues match the burned-in text and timing. The maximum caption rate is 16.7 characters per second and no cue exceeds two lines. Timing claims refer to device updates. The file edits show no timer.
- [x] The original read contained 77 words. The new script has 119 over 47.4 seconds, approximately 151 words per minute. The last beat of the 100 BPM score is instrumental.
- [x] The longest low-motion interval fell from 6.6 seconds to 1.8 seconds on the final trial screen. This estimate uses mean absolute changes below 0.15 on a 0–255 grayscale. The comparison sampled the top 900 pixels at 10 fps, resized to 480 × 225 to exclude captions. Perceived pacing still needs a viewer review.
- [x] The voice mix was exercised with a temporary test signal in a separate directory. No test audio appears in the deliverables.
- [x] Five PNGs were checked at 1270 × 760.

## Remaining checks

- [ ] Review the cuts with the owner and listen to the final voice-over mix once recorded.
- [ ] Verify playback, readability and the poster fallback on physical iPhones, including Low Power Mode, and Android phones. Run desktop Safari on macOS.
- [ ] Check the vertical safe area in Instagram and TikTok with their overlays enabled.
- [ ] Deploy the page and upload the chosen cuts, subtitles and README attachment when ready. No external content has been published.

