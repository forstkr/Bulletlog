import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val localProps = Properties().apply {
    val propsFile = rootProject.file("local.properties")
    if (propsFile.exists()) {
        propsFile.inputStream().use { load(it) }
    }
}

fun configVal(vararg keys: String, defaultValue: String = ""): String {
    for (k in keys) {
        val fromProp = localProps.getProperty(k)?.trim()
        if (!fromProp.isNullOrEmpty()) return fromProp
        val fromEnv = System.getenv(k)?.trim()
        if (!fromEnv.isNullOrEmpty()) return fromEnv
    }
    return defaultValue
}

@Suppress("UNCHECKED_CAST")
fun readGoogleServices(): Map<String, String> {
    val gsFile = file("google-services.json")
    if (!gsFile.exists()) return emptyMap()
    return try {
        val root = JsonSlurper().parse(gsFile) as? Map<String, Any?> ?: return emptyMap()
        val projectInfo = root["project_info"] as? Map<String, Any?>
        val clients = root["client"] as? List<Map<String, Any?>> ?: emptyList()
        val targetClient = clients.firstOrNull { client ->
            val info = client["client_info"] as? Map<String, Any?>
            val androidInfo = info?.get("android_client_info") as? Map<String, Any?>
            androidInfo?.get("package_name") == "com.forstkr.bulletlog.widget"
        } ?: clients.firstOrNull()

        val clientInfo = targetClient?.get("client_info") as? Map<String, Any?>
        val apiKeys = targetClient?.get("api_key") as? List<Map<String, Any?>>
        val oauthClients = targetClient?.get("oauth_client") as? List<Map<String, Any?>>
        val services = targetClient?.get("services") as? Map<String, Any?>
        val appInvite = services?.get("appinvite_service") as? Map<String, Any?>
        val otherPlatformClients =
            appInvite?.get("other_platform_oauth_client") as? List<Map<String, Any?>>

        val webOauthClient = oauthClients?.firstOrNull { oc ->
            (oc["client_type"] as? Number)?.toInt() == 3
        } ?: otherPlatformClients?.firstOrNull { oc ->
            (oc["client_type"] as? Number)?.toInt() == 3
        }

        buildMap {
            (projectInfo?.get("project_id") as? String)?.let { put("project_id", it) }
            (projectInfo?.get("project_number") as? String)?.let { put("project_number", it) }
            (projectInfo?.get("storage_bucket") as? String)?.let { put("storage_bucket", it) }
            (clientInfo?.get("mobilesdk_app_id") as? String)?.let { put("app_id", it) }
            (apiKeys?.firstOrNull()?.get("current_key") as? String)?.let { put("api_key", it) }
            (webOauthClient?.get("client_id") as? String)?.let { put("web_client_id", it) }
        }
    } catch (_: Exception) {
        emptyMap()
    }
}

val gs = readGoogleServices()

fun gsOrConfig(gsKey: String?, vararg envKeys: String, defaultValue: String = ""): String {
    val fromGs = if (gsKey != null) gs[gsKey]?.trim() else null
    if (!fromGs.isNullOrEmpty()) return fromGs
    return configVal(*envKeys, defaultValue = defaultValue)
}

fun escapeBuildConfig(value: String): String =
    "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

val keystorePath = configVal("ANDROID_KEYSTORE_PATH")
val keystoreFile = if (keystorePath.isNotEmpty()) file(keystorePath) else null
val hasReleaseKeystore = keystoreFile != null && keystoreFile.exists()

android {
    namespace = "com.forstkr.bulletlog.widget"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.forstkr.bulletlog.widget"
        minSdk = 26
        targetSdk = 35
        versionCode = 10
        versionName = "1.3.4"

        buildConfigField(
            "String",
            "FIREBASE_API_KEY",
            escapeBuildConfig(gsOrConfig("api_key", "VITE_FIREBASE_API_KEY"))
        )
        buildConfigField(
            "String",
            "FIREBASE_PROJECT_ID",
            escapeBuildConfig(gsOrConfig("project_id", "VITE_FIREBASE_PROJECT_ID"))
        )
        buildConfigField(
            "String",
            "FIREBASE_STORAGE_BUCKET",
            escapeBuildConfig(gsOrConfig("storage_bucket", "VITE_FIREBASE_STORAGE_BUCKET"))
        )
        buildConfigField(
            "String",
            "FIREBASE_MESSAGING_SENDER_ID",
            escapeBuildConfig(gsOrConfig("project_number", "VITE_FIREBASE_MESSAGING_SENDER_ID"))
        )
        buildConfigField(
            "String",
            "FIREBASE_APP_ID",
            escapeBuildConfig(gsOrConfig("app_id", "ANDROID_FIREBASE_APP_ID", "VITE_FIREBASE_APP_ID"))
        )
        buildConfigField(
            "String",
            "GOOGLE_WEB_CLIENT_ID",
            escapeBuildConfig(gsOrConfig("web_client_id", "ANDROID_GOOGLE_WEB_CLIENT_ID"))
        )
        buildConfigField(
            "String",
            "ALLOWED_EMAIL",
            escapeBuildConfig(configVal("VITE_ALLOWED_EMAIL"))
        )
        buildConfigField(
            "String",
            "WEB_APP_URL",
            escapeBuildConfig(
                configVal(
                    "BULLETLOG_WEB_URL",
                    defaultValue = "https://forstkr.github.io/Bulletlog/"
                )
            )
        )
        buildConfigField(
            "String",
            "GCAL_SCRIPT_URL",
            escapeBuildConfig(configVal("VITE_GCAL_SCRIPT_URL"))
        )
        buildConfigField(
            "String",
            "UPDATE_MANIFEST_URL",
            escapeBuildConfig(
                configVal(
                    "WIDGET_UPDATE_MANIFEST_URL",
                    defaultValue = "https://github.com/forstkr/Bulletlog/releases/latest/download/version.json"
                )
            )
        )
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = keystoreFile
                storePassword = configVal("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = configVal("ANDROID_KEY_ALIAS")
                keyPassword = configVal("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (hasReleaseKeystore) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("com.google.firebase:firebase-firestore")

    implementation("androidx.glance:glance-appwidget:1.1.1")
    implementation("androidx.glance:glance-material3:1.1.1")

    implementation("androidx.browser:browser:1.8.0")
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.9.0")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
