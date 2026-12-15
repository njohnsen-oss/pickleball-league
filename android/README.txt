PICKLEBALLERS FOR ANDROID (Phase 16)
====================================

What it does
  - The league site in native tabs (Standings, Log, Score, History, More), so
    every site feature works in the app and site updates arrive without an
    app update. The site's own tab bar is hidden in the app.
  - Score tab (native): the live game with big Point / Fault buttons that buzz,
    Undo, Save to league and Rematch. "Start a game" opens the site's Live page
    to pick players. Practice game: made-up players, no passcode, nothing saved.
  - The live score as a notification while a game is on (Android's version of
    the iPhone's lock-screen score). It updates from the phone that has the
    app open; every phone needs push messages, a later step.
  - Home screen widget: the live score during a game, the top 3 the rest of
    the time.
  - The passcode: unlocking the site in the app (More > Site settings) also
    unlocks the Score tab; or More > Enter passcode. It stays on the phone.
  Needs Android 8 or later.

Folder
  app/src/main/java/.../MainActivity.kt   tabs, the site (WebView), More pages
  .../ScoreScreen.kt                      Score tab, passcode, More screen
  .../LiveViewModel.kt                    follows the live game, taps, haptics
  .../LiveCore.kt                         rules engine, models, practice games
  .../LeagueApi.kt                        the league backend (Supabase)
  .../LiveNotification.kt                 the live-score notification
  .../LeagueWidget.kt                     the home screen widget (Glance)
  app/src/test/                           tests: 150 games from the site's
                                          engine, models, practice games

Every change to android/ is built on GitHub's free Linux runners (Actions >
Android app): tests, a test APK and the Google Play bundle. No Android Studio
needed; you can open this folder in Android Studio on Windows if you want to.

Try it on an Android phone (free)
  1. On the phone, sign in to github.com, open Actions > Android app > the
     newest green run > Artifacts > pickleballers-test-apk.
  2. Unzip it and open app-debug.apk. Allow your browser or Files app to
     install apps when Android asks.
  3. Updates: install the newer APK over it.

Google Play: PLAY-STORE.txt.
