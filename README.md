# Roulette predictor

Watches a live video of a real roulette wheel, times the ball and the wheel from the frames, and calls where the ball will land as a group of neighbouring numbers. It reads where each ball lands and learns the wheel as it goes.

Two ways to use it:

- **`roulette-overlay.js`** runs inside the web page that shows the wheel's video and draws the call over that video.
- **`index.html`** is a standalone page that reads a camera, a captured tab or window, or a direct video link.

## Add-on for a wheel web page

**If you run the site:** upload `roulette-overlay.js` and add this line to the wheel page:

```html
<script src="/roulette-overlay.js" defer></script>
```

The add-on stays hidden for every visitor. To turn it on for a device, open the page once with `#predictor` at the end of its address; that device remembers it. Open the page with `#predictor=off`, or use **Turn off on this device** in the panel, to turn it off.

**Without changing the site:** make a browser bookmark whose address is:

```
javascript:(function(){window.__rpoGo=1;if(window.__rpo){window.__rpo.toggle();return}var s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/zpphtp4nvm-ai/roulette-predictor@main/roulette-overlay.js';document.head.appendChild(s)})()
```

On the wheel page, tap the bookmark. Tapping it again hides or shows the panel. This needs the site to allow scripts from other addresses.

## Limits

- The video must stay playing inside the page. On iPhone, the full-screen player hides anything drawn over it.
- A player embedded from another site, such as YouTube, can't be read.
- A video served from another site can only be read if that server allows it (CORS).
- The ball's bounces at the end are random, so the call is a group of numbers, not a single number. The panel shows how often the group has caught the ball so far.

Using a device to predict outcomes in a licensed casino is illegal in some places, including Nevada (NRS 465.075). This is for a home or private wheel.
