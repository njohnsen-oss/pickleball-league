plugins {
    id("com.android.application")
}

// The site this app opens. Change both here and in res/values/strings.xml
// (asset_statements) if the league moves to its own domain.
val siteHost = "njohnsen-oss.github.io"

android {
    namespace = "com.njohnsen.pickleballers.web"
    compileSdk = 36

    defaultConfig {
        // Not the same as the native app (com.njohnsen.pickleballers), so both
        // can be built. Google Play should only get one of them: see README.txt.
        applicationId = "com.njohnsen.pickleballers.web"
        minSdk = 26
        targetSdk = 36 // Google Play has required 36 since 2026-08-31
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0"
        manifestPlaceholders["siteHost"] = siteHost
    }

    // Same upload key as the native app (Google Play lets one upload key
    // sign several apps). Without the GitHub secrets the bundle is unsigned.
    val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
    if (keystorePath != null) {
        signingConfigs {
            create("upload") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystorePath != null) signingConfig = signingConfigs.getByName("upload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // Google's Trusted Web Activity launcher: opens the site in Chrome full
    // screen, falls back to a Custom Tab, and passes web notifications through.
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.5.0")
}
