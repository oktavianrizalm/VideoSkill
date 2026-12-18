# Reusable scenes (from `studio-editor/projects/pmb-itpln/compositions/`)

Copy the file, rename it, change the words and the times (seconds are local to
the scene, counted from its host's `data-start`), and update the host in
`index.html`. The host `id` must equal `data-composition-id`, and the script
must register `window.__timelines["<same id>"]`.

| File | Layer | What it does | Reuse for |
| --- | --- | --- | --- |
| `hook-back.html` | back z1 | big word (Inter 800, 250px) scrambles in on the spoken time | any hook big word |
| `hook-front.html` | front z3 | small lines stack in + lime chip with the question word (rotated -4°) | hook question |
| `simak.html` | front | "coba **simak** ini" + 12-square pixel burst on fixed vectors | turn / "dengerin ini" |
| `pmb-back.html` | back | one word scrambles into another ("pmb" -> "ITPLN"), 260px | brand / name reveal |
| `pmb-front.html` | front | 3 words in on their spoken times, underline sweep under one | explaining line |
| `ikatan.html` | front | SVG checkbox tick + lime chip + Playfair italic accent phrase | feature / benefit ✓ |
| `dibuka-back.html` | back | slam word 240px from scale 1.35 + lime highlight behind + shake | key moment / impact |
| `dibuka-front.html` | front | grey word + "→ sebentar lagi" | supporting line to the slam |
| `info.html` | front | light line, scrambled big word with lime underline, ink chip | urgency |
| `cta-back.html` | back | "stay tune" 190px behind the head | CTA big word |
| `cta-front.html` | front | CSS Instagram glyph + lime "@handle" chip + pixel burst | CTA handle |

## Scene skeleton

```html
<template>
  <style>
    #root { position: absolute; inset: 0; }
    #w { position:absolute; left:0; top:500px; width:100%; text-align:center;
         font-family:"Inter",sans-serif; font-weight:800; font-size:250px;
         letter-spacing:-0.06em; color:#111; opacity:0; }
  </style>
  <div id="root" data-composition-id="my-scene" data-width="1080" data-height="1920">
    <div id="w">lulus,</div>
  </div>
  <script>
    (function () {
      const tl = gsap.timeline({ paused: true });
      tl.fromTo("#w", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.3, ease: "power3.out" }, 0.78);
      window.__timelines["my-scene"] = tl;
    })();
  </script>
</template>
```

Host in `index.html` (back layer example):

```html
<div id="my-scene" class="back" data-composition-id="my-scene" data-composition-src="compositions/my-scene.html"
     data-start="0" data-duration="3.3" data-track-index="1" data-track-kind="graphics"
     data-width="1080" data-height="1920"></div>
```

## Deterministic scramble helper

```js
function scramble(tl, el, finalText, at, dur) {
  const G = "#%&@$*+=?!<>/01xzqkw"; const st = { p: 0 };
  tl.fromTo(st, { p: 0 }, { p: 1, duration: dur, ease: "none", onUpdate: function () {
    const n = finalText.length, fr = Math.floor(this.time() * 24); let s = "";
    for (let i = 0; i < n; i++) { const ch = finalText[i];
      if (ch === " " || st.p * (n + 1) > i + 1) { s += ch; continue; }
      const h = (((i + 3) * 73856093) ^ ((fr + 7) * 19349663)) >>> 0;
      s += G[h % G.length]; }
    el.textContent = s; } }, at);
}
```

## Root `index.html` essentials

- `#bg` + `#floor` (z0), `#cam` (z2) holding the `<video id="person" class="clip" ... muted>`
  and the freeze `<img id="person-hold" class="clip">`, back hosts (z1),
  front hosts (z3), `<audio id="vo">`, SFX `<audio>` clips, `<audio id="bgm">`.
- Root timeline only animates `#cam` (framing + punch-ins).
