# MQTTPingTrackerAPI

**A phone-friendly way to see whether your locations' networks are up, and
to get a notification on your phone when one goes down.**

## What it does

[MQTTPingTracker](../MQTTPingTracker) puts small "agents" at each location.
They keep pinging important things (the internet gateway, servers, and so
on) and report what they see. This project takes those reports and turns
them into:

- **A web app you can install on your phone** (or open in any browser). It
  shows every location as a colour:
  - 🟢 **Green**: everything is answering.
  - 🟡 **Yellow**: one check was missed. Probably a blip, worth watching.
  - 🔴 **Red**: checks keep failing. Something is likely down.
  - ⚪ **Unknown**: we haven't heard from that location's agent yet.

  Each location is a small card showing its name in its colour. Tap a card
  to open it and see what each watching server reports. Tap it again to
  close it. The watching servers at the top work the same way: green while
  they're reporting, red when one has gone quiet, and yellow when its
  results don't match the other servers' and are being ignored.

  The switch at the top picks the look: half-circle follows your phone,
  sun is light, moon is dark.
- **Alerts on your phone.** Turn on "Alerts on this phone" in the app and
  you'll get a push notification when a location turns red, and the alert
  clears itself once the location has been green again for a while.
- **Ignoring a known problem.** If you already know a location is down
  (planned work, say), you can ignore it until it comes back. The ignore
  applies to everyone's phone, so nobody gets nagged.

## Using it

Open **https://pwa.biztechro.com** and sign in. Cloudflare handles the
sign-in, so only approved people can get in.

To install it like a regular app:

- **iPhone:** open the site in Safari, tap **Share**, then **Add to Home
  Screen**. (iPhones only deliver alerts to the installed app, not to a
  Safari tab.)
- **Android:** open the site in Chrome, tap the **⋮** menu, then **Install
  app** or **Add to Home screen**.

Then open the app and turn on **Alerts on this phone** if you want
notifications.

## Good to know

- The colours show what's happening **right now**. For history and graphs,
  use MQTTPingTracker itself.
- If the server restarts, the colours take a few moments to fill back in.
  Your alerts, ignores and settings are saved and aren't lost.
- If you stop getting alerts after a server rebuild, turn **Alerts on this
  phone** off and on again.

## Running it yourself

On a computer with [Node.js](https://nodejs.org/) installed:

- **Mac / Linux:** run `./start.sh`
- **Windows:** double-click `start.bat`

The script checks your setup, creates a settings file (`.env`) if you
don't have one, and starts the server at `http://localhost:3003`.

## More detail

Everything technical, including how it works inside, Docker, deploying to
TrueNAS, the full list of API routes, testing, and what isn't built yet, is
in **[DETAILS.md](DETAILS.md)**. The plans and to-do list are in
[PLAN.md](PLAN.md).

## License

MIT. See [LICENSE](LICENSE).
