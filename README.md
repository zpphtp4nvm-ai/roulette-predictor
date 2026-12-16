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

**Without changing the site, on iPhone or iPad:** use a bookmark or a Shortcut. Both load the add-on into the page you are on. They need the site to allow scripts from other addresses.

*Bookmark.* Bookmark any page, then edit the bookmark and replace its address with:

```
javascript:(function(){var s=document.createElement('script');s.src='https://cdn.jsdelivr.net/gh/zpphtp4nvm-ai/roulette-predictor@f6ae9e8f3e3a27f6ef2c5778465dfe7e44c38ca7/roulette-overlay.js?go';document.documentElement.appendChild(s)})()
```

On the wheel page, open the **Bookmarks** list (the book icon) and tap the bookmark there. Running it from the address bar's suggestions is blocked by Safari and shows "JavaScript isn't allowed to be used this way". Tapping it again hides or shows the panel.

*Shortcut* (works where bookmarks are blocked). In Settings, turn on **Apps → Shortcuts → Advanced → Allow Running Scripts**. In the Shortcuts app, create a shortcut with one action, **Run JavaScript on Web Page**, containing:

```
var s = document.createElement('script');
s.src = 'https://cdn.jsdelivr.net/gh/zpphtp4nvm-ai/roulette-predictor@f6ae9e8f3e3a27f6ef2c5778465dfe7e44c38ca7/roulette-overlay.js?go';
document.documentElement.appendChild(s);
completion(true);
```

In the shortcut's details, turn on **Show in Share Sheet**. On the wheel page, tap **Share** and pick the shortcut.

## Limits

- The video must stay playing inside the page. On iPhone, the full-screen player hides anything drawn over it.
- A player embedded from another site, such as YouTube, can't be read.
- A video served from another site can only be read if that server allows it (CORS).
- The ball's bounces at the end are random, so the call is a group of numbers, not a single number. The panel shows how often the group has caught the ball so far.

Using a device to predict outcomes in a licensed casino is illegal in some places, including Nevada (NRS 465.075). This is for a home or private wheel.
