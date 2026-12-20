// The Play Store version of the web app (Phase 18h): a Trusted Web Activity
// that opens the league site full screen in Chrome. No app code of its own;
// see play-web/README.txt. Built by GitHub (Actions > Play Store web app).
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "PickleballersWeb"
include(":app")
