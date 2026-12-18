# House style (from the aslaniedits reference reels)

References: https://www.instagram.com/p/DfZivEts0Fz/ and
https://www.instagram.com/aslaniedits/reel/Dfp71y-s_R-/ . Worked example:
`studio-editor/output/pmb-itpln_v1.mp4`.

## Canvas
- 1080x1920, 30 fps, 9:16. Keep key text inside the reels safe zone
  (`check --safe-zone reels`): roughly y 250-1500, x 60-1020.

## Look: white studio (default)
- Background: `radial-gradient(120% 60% at 50% 38%, #ffffff 0%, #f6f6f3 55%, #ecece8 100%)`
  plus a floor band at the bottom 520 px: `linear-gradient(180deg, transparent, rgba(0,0,0,.035))`.
- Palette, no other colours:
  - ground `#F5F5F2`
  - ink `#111111`
  - grey `#9A9A96`
  - accent lime `#C6F432`
- Dark variant (when asked): ground `#0E0E0E` with a soft spotlight, ink white,
  same lime.

## Person
- The cutout (`assets/person.webm`, VP9 with alpha) sits inside `#cam`
  (z-index 2), scaled **0.80 from the bottom centre**
  (`transformOrigin:"50% 100%"`). The head then sits around y 600-900 and the
  top 300-600 px is free for type.
- Punch-ins: animate `#cam` scale 0.80 -> 0.84-0.90 on the emphasis words, 0.3-0.35 s
  `power3.inOut`; return to 0.80 on the next beat. Slow drift 0.80 -> 0.825
  during the final freeze frame.

## Layering (the signature look)
- **Back layer** (z-index 1): one BIG word per beat, *behind* the head, 30-55%
  covered. Example: "lulus,", "ITPLN", "dibuka!", "stay tune".
- **Front layer** (z-index 3): small lines, chips, icons, checkboxes. Never over the face.
- Each beat = one back scene + one front scene, starting at the same second.

## Type
- Inter 300, 58-76 px, lowercase, for the lines.
- Inter 800/900, lowercase, tracking -0.06em, 150-260 px, for the big words.
- Playfair Display *italic*, used ONCE per video as the accent phrase.
- Words appear on the exact spoken time from the transcript (±0.05 s).

## Signature elements
- **Scramble text**: random glyphs `#%&@$*+=?!<>/01xzqkw` resolving left to right
  in 0.45-0.6 s, 24 changes/s, deterministic hash. Pair with `typing.mp3`.
- **Lime chip**: ink text on a lime box (or lime text on an ink box), padding
  6px 26px 12px, rotated -4..4 deg, enters `back.out(1.8)` from scale 0.4. Pair with `pop.mp3`.
- **Lime highlight behind a word**: block under the lower half of the word,
  `scaleX 0 -> 1` from the left in 0.3 s.
- **Underline sweep**: `background-size: 0% -> 100%` on a linear-gradient line.
- **Pixel burst**: 8-12 small squares (lime + ink) flying out on fixed vectors.
- **Checkbox tick**: an SVG box whose tick draws via `stroke-dashoffset`.
- **Shake on the slam word**: x ±8-10 px, 0.04-0.05 s yoyo, 3-5 repeats.
- **Icon glyphs** (e.g. a CSS Instagram mark) for the CTA.

## Motion
- Entrances 0.2-0.4 s `power3.out` (chips `back.out(1.8)`, slams `power4.out` from scale 1.35).
- Exits 0.08-0.2 s `power2.in`, upwards 40 px. Hold every line long enough to
  read (check warns `line_unread`).
- No fade-only titles, no lower-third bars, no drop shadows, no gradient text, no emoji.

## Beat structure for a 15 s reel
1. 0-3 s **hook**: a question built from 3 short words, the last one in a lime chip.
2. 3-4.5 s **turn**: "coba simak ini" + pixel burst.
3. 4.5-10 s **body**: 2-3 beats, one big word each, a slam on the key word.
4. 10-12.5 s **urgency**: "jangan sampai ketinggalan".
5. 12.5-end **CTA**: "stay tune" + icon + @handle chip, held on a freeze frame.

## Sound
- Voice 1.0 (from the footage).
- SFX: whoosh on every beat change (rotate 3 takes), pop on chips, typing on
  scrambles, sparkle on a burst, riser -> impact-bass on the slam word. Volumes 0.25-0.55.
- Music bed 0.14 under the voice, starting strong at 0 s, fading out at the end.
- Master: -14 LUFS, true peak -1 dB.
