PICKLEBALLERS ON GOOGLE PLAY, THE WEB APP VERSION (Phase 18h)
==============================================================
2026-12-20. Built and tested by GitHub; nothing has gone to Google Play.

What this is
  A small Android package (a "Trusted Web Activity") that opens the league
  site full screen in Chrome, with the Pickleballers icon and launch screen.
  Everything inside is the website, so it updates whenever the site does:
  no new upload for site changes. It gets the install card's offline copy,
  live scoring, notifications and the share target from the web app.

  Package name: com.njohnsen.pickleballers.web
  Opens:        https://njohnsen-oss.github.io/pickleball-league/index.html
  Built by:     GitHub > Actions > "Play Store web app" (on every change to
                play-web/). Download "pickleballers-web-test-apk" to try it
                on a phone, "pickleballers-web-play-bundle" for Google Play.

Pick ONE app for Google Play
  The repo also has the native Android app (android/, package
  com.njohnsen.pickleballers). Google Play treats two near-identical apps
  from one developer as spam, so upload only one of them. This one is less
  to look after (no Android code; it is the website). The native one has
  the home-screen widget and works without Chrome.


WHAT NOAH DOES (in order)
-------------------------
1. Google Play developer account, if not done yet ($25 once):
   android/PLAY-STORE.txt part 2, step 1.

2. Upload key, if not done yet: android/PLAY-STORE.txt part 2, steps 2 and 3.
   This app uses the same four GitHub secrets (ANDROID_KEYSTORE_BASE64 and
   the rest), so if they're already there, skip this.

3. Re-run GitHub > Actions > "Play Store web app" so the bundle is signed.
   Download "pickleballers-web-play-bundle".

4. Play Console > Create app > name "Pickleballers", App, Free. Upload the
   bundle to Internal testing first. Keep Play App Signing on (the default).

5. Copy the app signing key's fingerprint:
   Play Console > the app > Test and release > App integrity > App signing
   > "App signing key certificate" > SHA-256 certificate fingerprint.
   (It's public information, not a secret.)

6. Put the site's half of the handshake online. Android only hides the
   browser bar if the site's own domain root has a file saying this app
   belongs to it:
     https://njohnsen-oss.github.io/.well-known/assetlinks.json
   That's the root of the domain, not /pickleball-league/, so it needs a
   second repo called exactly njohnsen-oss.github.io (GitHub serves it at the
   root). In GitHub: New repository > name njohnsen-oss.github.io > Public >
   add a file at .well-known/assetlinks.json with the text of
   play-web/assetlinks.json.template, the fingerprint from step 5 pasted in
   (keep the quotes). Also add an empty file named .nojekyll so GitHub
   publishes the .well-known folder. Settings > Pages > Deploy from branch
   main. If the league ever moves to its own domain, the file goes there
   instead, and play-web/app/build.gradle.kts and res/values/strings.xml
   change to the new address.
   Until this is done the app still works, with a thin browser bar on top.

7. Check it on a phone from Internal testing: no address bar at the top
   means step 6 worked. Then fill in the store listing (below), content
   rating and target audience, and follow android/PLAY-STORE.txt part 2,
   steps 7 and 8 (closed test with 12 testers for 14 days, then production).


STORE LISTING (paste into Play Console > Grow users > Store presence)
---------------------------------------------------------------------
App name (30 max):
  Pickleballers

Short description (80 max):
  Standings, live scores and game logging for the FreightWise pickleball league.

Full description:
  Pickleballers is the home of the FreightWise pickleball league.

  - Standings and power rankings, updated as games are logged
  - Follow a game live, point by point, or score one courtside
  - Log a finished game in a few taps, or share a score into the app
  - Brackets, team pages and each player's history
  - Notifications when a live game starts and when results are in
  - Works on a spotty gym connection: the last standings stay on your phone

  It's free and has no ads. Made by league members for league members.

Category: Sports.  Contact email: Noah's.  Privacy policy:
  https://njohnsen-oss.github.io/pickleball-league/privacy.html

Graphics:
  App icon 512x512: icons/icon-512.png
  Feature graphic 1024x500 and phone screenshots: the native app's
  screenshots (Actions > Android app > "android-screenshots") show the same
  screens, or take them on a phone from Internal testing.

Data safety form: the same answers as android/PLAY-STORE.txt part 5 (game
taps; name and email for the optional sign-in). Add one line: notification
sign-ups are kept on the league server without a name, to send live and
results alerts (App functionality, optional).
