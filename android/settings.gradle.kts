// Pickleballers for Android (Phase 16). Built on GitHub's free Linux runners
// (Actions > Android app); see android/README.txt.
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
rootProject.name = "Pickleballers"
include(":app")
