PICKLEBALLERS FOR IPHONE AND APPLE WATCH (Phases 8, 14, 15)
==========================================================

THE IPHONE APP (Phase 15)
  - The league site in native tabs (Standings, Log, Score, History, More), so
    every site feature works in the app and site updates arrive without an
    App Store update. The site's own tab bar is hidden in the app.
  - Score tab (native): the live game with big Point / Fault buttons that buzz,
    Undo, Save to league and Rematch. "Start a game" opens the site's Live page
    to pick players. Practice game works here too.
  - The live score on the lock screen and in the Dynamic Island (a Live
    Activity) while a game is on. It updates from the phone that has the app
    open; updating it on everyone's phones needs Apple push notifications
    (needs the paid Apple Developer account, so later).
  - Home and lock screen widget: the live score during a game, the top 3 of
    the standings the rest of the time.
  - The passcode: unlocking the site in the app (More > Site settings) also
    unlocks the Score tab; or enter it under More > Passcode. It stays in the
    phone's keychain.
  - Carries the watch app: installing the iPhone app offers the watch app too.
  Needs iOS 17 or later.

THE WATCH APP
A scoring app for the wrist. It uses the same backend calls as the Apple Watch
Shortcuts (Phase 7), so the phone and the TV link follow every tap. It also
works without the iPhone app.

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
  - Practice game (Phase 14): score a made-up game with the same rules, no
    passcode, nothing sent to the league. On the first screen, under "No live
    game", and in Settings. It's also how App Review tries the app.
  Needs watchOS 10 or later.

Folder
  project.yml       XcodeGen project (makes Pickleballers.xcodeproj)
  Phone/            the iPhone app (SwiftUI; WebPage.swift shows the site)
  PhoneWidgets/     iPhone widget and the lock-screen live score
  Watch/            the watch app (SwiftUI)
  WatchScore/       the watch-face complication (WidgetKit)
  Shared/           the live-game store, haptics, keychain and colors (both apps)
  LiveCore/         scoring engine, data models, league API client
                    (Swift package; its tests check the engine against 150
                    games played through the site's own JavaScript engine)
  screenshots.sh    App Store screenshots in the simulators
  APP-STORE.txt     TestFlight and App Store: every step, the listing, review notes

Every change to apple/ is built on GitHub's free Macs (Actions tab, "Apple apps")
with Xcode 26, the version the App Store requires, so it's known to compile before
anyone has a Mac. That run also checks what the App Store looks at, takes the App
Store screenshots (screenshots.sh) and has them and the generated Xcode project to
download.

HOW TO SHIP IT (pick one)

A) You have a Mac (free)
  1. Install Xcode from the Mac App Store, then Homebrew, then: brew install xcodegen
  2. In Terminal: cd into this watch folder, run: xcodegen
  3. Open Pickleballers.xcodeproj. For each target (Pickleballers,
     PickleballersWidgets, PickleballersWatch, PickleballersWatchScore):
     Signing & Capabilities > Team: sign in with your Apple ID and pick it.
  4. Plug in your iPhone (with the watch paired), pick it as the run
     destination, press Run. The watch app installs from the iPhone's Watch app.
  With a free Apple ID the app stops opening after 7 days; press Run again to
  renew it.

B) No Mac, Apple Developer Program ($99/yr): TestFlight and the App Store
  APP-STORE.txt in this folder has every step, the listing text, the review
  notes and the privacy answers. GitHub's Macs build and upload the app.

C) Someone else's Mac (one time)
  Same as A on their Mac. Free signing still expires every 7 days.

Bundle IDs: com.njohnsen.pickleballers (iPhone), .widgets (its widgets),
.watchkitapp (watch) and .watchkitapp.score (complication). Change them in
project.yml if Apple says they're taken.
