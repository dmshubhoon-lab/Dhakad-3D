plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "com.dhakad.three"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.dhakad.three"
        minSdk = 29          // MediaStore.Downloads needs no storage permission on 29+
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }
    buildTypes { release { isMinifyEnabled = false } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
dependencies {
    implementation("androidx.webkit:webkit:1.11.0")   // WebViewAssetLoader: serves bundled files over https
}
