PICKLEBALLERS FOR APPLE WATCH (Phase 8)
=======================================

A watch-only app for scoring the live game from your wrist. It uses the same
backend calls as the Apple Watch Shortcuts (Phase 7), so the phone and the TV
link follow every tap.

What it does
  - Live score on the wrist: team names in their colors, the score, the call
    (like 6-0-2) and who serves. Kept in sync with the phone and TV.
  - Big Point / Fault buttons, plus Undo. Each tap shows on the watch at once
    (scored on the watch with the same rules as the site), then the league
    backend confirms it.
  - Haptics: a click for a point, different buzzes for 2nd server, side out
    and game point, and a success buzz when the game ends.
  - Save to league (asks first) and Rematch (same players, sides swapped, the
    side that lost serves first).
  - Watch-face complication with the live score and call. watchOS limits how
    often it refreshes, so it can trail the app a little.
  - Settings: your admin or scorekeeper passcode (kept in the watch keychain)
    and the league link (leave as is for the live league).
  Needs watchOS 10 or later.

Folder
  project.yml       XcodeGen project (makes Pickleballers.xcodeproj)
  App/              the watch app (SwiftUI)
  Widget/           the watch-face complication (WidgetKit)
  LiveCore/         scoring engine, data models, league API client
                    (Swift package; its tests check the engine against 150
                    games played through the site's own JavaScript engine)

Every change to watch/ is built on GitHub's free Macs (Actions tab, "Watch app"),
so it's known to compile before anyone has a Mac. That run also has the generated
Xcode project to download.

HOW TO SHIP IT (pick one)

A) You have a Mac (free)
  1. Install Xcode from the Mac App Store, then Homebrew, then: brew install xcodegen
  2. In Terminal: cd into this watch folder, run: xcodegen
  3. Open Pickleballers.xcodeproj. Click the Pickleballers target > Signing &
     Capabilities > Team: sign in with your Apple ID and pick it. Do the same
     for the PickleballersWidget target.
  4. Pair: plug in your iPhone (with the watch paired), pick your watch as the
     run destination, press Run.
  With a free Apple ID the app stops opening after 7 days; press Run again to
  renew it.

B) No Mac, Apple Developer Program ($99/yr)
  Follow the steps at the top of .github/workflows/watch-testflight.yml, then run
  that workflow from the Actions tab. It builds on GitHub's Macs and uploads to
  TestFlight; install TestFlight on your iPhone and add the app to your watch.

C) Someone else's Mac (one time)
  Same as A on their Mac. Free signing still expires every 7 days.

Bundle IDs are com.njohnsen.pickleballers.watchapp (and .score for the
complication). Change them in project.yml if Apple says they're taken.
