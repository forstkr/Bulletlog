package com.forstkr.bulletlog.widget

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.lifecycleScope
import com.forstkr.bulletlog.widget.data.AppUpdater
import com.forstkr.bulletlog.widget.data.BulletlogFirebase
import com.forstkr.bulletlog.widget.data.BulletlogRepository
import com.forstkr.bulletlog.widget.data.UpdateInfo
import com.forstkr.bulletlog.widget.data.WidgetCacheStore
import com.forstkr.bulletlog.widget.data.WidgetSnapshot
import com.forstkr.bulletlog.widget.widget.BulletlogGlanceWidget
import com.forstkr.bulletlog.widget.worker.WidgetSyncWorker
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.OAuthProvider
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : ComponentActivity() {

    private var uiSnapshot by mutableStateOf<WidgetSnapshot?>(null)
    private var isBusy by mutableStateOf(false)
    private var statusMessage by mutableStateOf<String?>(null)
    private var errorMessage by mutableStateOf<String?>(null)
    private var availableUpdate by mutableStateOf<UpdateInfo?>(null)
    private var isCheckingUpdate by mutableStateOf(false)
    private var updateDownloadProgress by mutableStateOf<Int?>(null)
    private var pendingInstallApk: File? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        BulletlogFirebase.ensureInitialized(this)
        refreshLocalAndRemoteState()
        checkForAppUpdate(silent = true)

        setContent {
            CompanionScreen(
                isConfigured = BulletlogFirebase.isConfigured(),
                snapshot = uiSnapshot ?: WidgetCacheStore.read(this),
                isBusy = isBusy,
                statusMessage = statusMessage,
                errorMessage = errorMessage,
                availableUpdate = availableUpdate,
                isCheckingUpdate = isCheckingUpdate,
                updateDownloadProgress = updateDownloadProgress,
                onSignIn = { startSignIn() },
                onRefresh = { triggerManualRefresh() },
                onOpenWeb = { openWebApp() },
                onSignOut = { performSignOut() },
                onCheckUpdate = { checkForAppUpdate(silent = false) },
                onInstallUpdate = { startInAppUpdate() },
            )
        }
    }

    override fun onResume() {
        super.onResume()
        uiSnapshot = WidgetCacheStore.read(this)
        val pendingFile = pendingInstallApk
        if (pendingFile != null && pendingFile.exists() && packageManager.canRequestPackageInstalls()) {
            pendingInstallApk = null
            AppUpdater.launchInstaller(this, pendingFile)
        }
    }

    private fun refreshLocalAndRemoteState() {
        val currentAuth = BulletlogFirebase.auth(this)
        val currentUser = currentAuth?.currentUser
        uiSnapshot = WidgetCacheStore.read(this)

        if (currentUser != null && BulletlogFirebase.isEmailAllowed(currentUser.email)) {
            lifecycleScope.launch {
                val synced = BulletlogRepository.syncToday(this@MainActivity)
                uiSnapshot = synced
                BulletlogGlanceWidget().updateAll(this@MainActivity)
                WidgetSyncWorker.schedulePeriodic(this@MainActivity)
            }
        }
    }

    private fun startSignIn() {
        if (isBusy) return
        val auth = BulletlogFirebase.auth(this)
        if (auth == null) {
            errorMessage = "Firebase 설정이 아직 주입되지 않았습니다."
            return
        }

        isBusy = true
        errorMessage = null
        statusMessage = null

        lifecycleScope.launch {
            try {
                val webClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID.trim()
                if (webClientId.isNotEmpty()) {
                    try {
                        val credentialManager = CredentialManager.create(this@MainActivity)
                        val googleIdOption = GetGoogleIdOption.Builder()
                            .setFilterByAuthorizedAccounts(false)
                            .setServerClientId(webClientId)
                            .setAutoSelectEnabled(false)
                            .build()
                        val request = GetCredentialRequest.Builder()
                            .addCredentialOption(googleIdOption)
                            .build()
                        val result = credentialManager.getCredential(this@MainActivity, request)
                        val googleToken = GoogleIdTokenCredential.createFrom(result.credential.data)
                        val firebaseCred = GoogleAuthProvider.getCredential(googleToken.idToken, null)
                        auth.signInWithCredential(firebaseCred).await()
                    } catch (e: GetCredentialCancellationException) {
                        isBusy = false
                        return@launch
                    } catch (credErr: GetCredentialException) {
                        try {
                            signInWithWebOAuth(auth)
                        } catch (oauthErr: Exception) {
                            throw IllegalStateException(
                                "${oauthErr.localizedMessage ?: oauthErr.javaClass.simpleName} (1차: ${credErr.type})",
                                oauthErr
                            )
                        }
                    }
                } else {
                    signInWithWebOAuth(auth)
                }

                val signedInUser = auth.currentUser
                if (signedInUser == null) {
                    errorMessage = "Google 로그인에 실패했습니다."
                    isBusy = false
                    return@launch
                }

                if (!BulletlogFirebase.isEmailAllowed(signedInUser.email)) {
                    auth.signOut()
                    BulletlogRepository.clearOnSignOut(this@MainActivity)
                    uiSnapshot = WidgetCacheStore.read(this@MainActivity)
                    errorMessage = "허용되지 않은 Google 계정입니다. 등록된 개인 계정으로 로그인해 주세요."
                    isBusy = false
                    return@launch
                }

                val synced = BulletlogRepository.syncToday(this@MainActivity)
                uiSnapshot = synced
                BulletlogGlanceWidget().updateAll(this@MainActivity)
                WidgetSyncWorker.schedulePeriodic(this@MainActivity)
                statusMessage = "오늘 기록과 위젯을 동기화했습니다."
            } catch (e: Exception) {
                errorMessage = "로그인에 실패했습니다: ${e.localizedMessage ?: "잠시 후 다시 시도해 주세요"}"
            } finally {
                isBusy = false
            }
        }
    }

    private suspend fun signInWithWebOAuth(auth: com.google.firebase.auth.FirebaseAuth) {
        val provider = OAuthProvider.newBuilder("google.com")
            .addCustomParameter("prompt", "select_account")
            .build()
        auth.startActivityForSignInWithProvider(this, provider).await()
    }

    private fun triggerManualRefresh() {
        if (isBusy) return
        isBusy = true
        errorMessage = null
        statusMessage = null

        lifecycleScope.launch {
            try {
                val synced = BulletlogRepository.syncToday(this@MainActivity)
                uiSnapshot = synced
                BulletlogGlanceWidget().updateAll(this@MainActivity)
                if (synced.errorMessage == null) {
                    statusMessage = "위젯을 최신 상태로 새로고침했습니다."
                } else {
                    errorMessage = synced.errorMessage
                }
            } finally {
                isBusy = false
            }
        }
    }

    private fun performSignOut() {
        if (isBusy) return
        isBusy = true
        errorMessage = null
        statusMessage = null

        lifecycleScope.launch {
            try {
                BulletlogFirebase.auth(this@MainActivity)?.signOut()
                BulletlogRepository.clearOnSignOut(this@MainActivity)
                uiSnapshot = WidgetCacheStore.read(this@MainActivity)
                statusMessage = "로그아웃되었습니다."
            } finally {
                isBusy = false
            }
        }
    }

    private fun openWebApp() {
        val url = BuildConfig.WEB_APP_URL.takeIf { it.isNotBlank() }
            ?: "https://forstkr.github.io/Bulletlog/"
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
    }

    private fun checkForAppUpdate(silent: Boolean) {
        if (isCheckingUpdate || updateDownloadProgress != null) return
        isCheckingUpdate = true
        if (!silent) {
            errorMessage = null
            statusMessage = null
        }

        lifecycleScope.launch {
            try {
                val update = AppUpdater.checkForUpdate()
                availableUpdate = update
                if (!silent) {
                    statusMessage = if (update != null) {
                        "새 버전 v${update.versionName}을 바로 설치할 수 있습니다."
                    } else {
                        "현재 최신 버전(v${BuildConfig.VERSION_NAME})입니다."
                    }
                }
            } finally {
                isCheckingUpdate = false
            }
        }
    }

    private fun startInAppUpdate() {
        val update = availableUpdate ?: return
        if (updateDownloadProgress != null) return

        errorMessage = null
        statusMessage = null

        val cachedApk = AppUpdater.getCachedApkIfExists(this, update.versionCode)
        if (cachedApk != null) {
            val launched = AppUpdater.launchInstaller(this, cachedApk)
            if (!launched) {
                pendingInstallApk = cachedApk
                statusMessage = "앱 설치 권한을 허용한 뒤 돌아오면 자동으로 설치가 열립니다."
            }
            return
        }

        updateDownloadProgress = 0
        lifecycleScope.launch {
            try {
                val apkFile = AppUpdater.downloadApk(
                    context = this@MainActivity,
                    update = update,
                    onProgress = { pct ->
                        runOnUiThread {
                            updateDownloadProgress = pct
                        }
                    },
                )
                updateDownloadProgress = null
                val launched = AppUpdater.launchInstaller(this@MainActivity, apkFile)
                if (!launched) {
                    pendingInstallApk = apkFile
                    statusMessage = "앱 설치 권한을 허용한 뒤 돌아오면 자동으로 설치가 열립니다."
                }
            } catch (err: Exception) {
                updateDownloadProgress = null
                errorMessage = "업데이트 다운로드에 실패했습니다: ${err.localizedMessage ?: "네트워크를 확인해 주세요"}"
            }
        }
    }
}

private val Zinc900 = Color(0xFF18181B)
private val Zinc700 = Color(0xFF3F3F46)
private val Zinc500 = Color(0xFF71717A)
private val Zinc400 = Color(0xFFA1A1AA)
private val Zinc200 = Color(0xFFE4E4E7)
private val Zinc50 = Color(0xFFFAFAFA)
private val Red700 = Color(0xFFB91C1C)
private val Red50 = Color(0xFFFEF2F2)
private val Red200 = Color(0xFFFECACA)

@Composable
private fun CompanionScreen(
    isConfigured: Boolean,
    snapshot: WidgetSnapshot,
    isBusy: Boolean,
    statusMessage: String?,
    errorMessage: String?,
    availableUpdate: UpdateInfo?,
    isCheckingUpdate: Boolean,
    updateDownloadProgress: Int?,
    onSignIn: () -> Unit,
    onRefresh: () -> Unit,
    onOpenWeb: () -> Unit,
    onSignOut: () -> Unit,
    onCheckUpdate: () -> Unit,
    onInstallUpdate: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxSize(),
        color = Color.White,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 24.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            // Minimal Brand Mark matching LoginScreen.tsx
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .background(Zinc900, RoundedCornerShape(10.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .background(Color.White, CircleShape),
                )
            }

            Spacer(modifier = Modifier.height(16.dp))

            Text(
                text = "Bulletlog 위젯",
                fontSize = 22.sp,
                fontWeight = FontWeight.SemiBold,
                color = Zinc900,
            )

            Spacer(modifier = Modifier.height(6.dp))

            Text(
                text = "홈 화면에서 오늘의 기록을 확인하고 완료 체크합니다.",
                fontSize = 13.sp,
                color = Zinc500,
                textAlign = TextAlign.Center,
            )

            Spacer(modifier = Modifier.height(24.dp))

            if (!isConfigured) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = Zinc50,
                    border = BorderStroke(1.dp, Zinc200),
                ) {
                    Text(
                        text = "Firebase 설정이 아직 주입되지 않았습니다.\nandroid-widget/README.md 안내를 참고해 주세요.",
                        modifier = Modifier.padding(16.dp),
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                        color = Zinc700,
                        textAlign = TextAlign.Center,
                    )
                }
            } else if (!snapshot.signedIn) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = Zinc50,
                    border = BorderStroke(1.dp, Zinc200),
                ) {
                    Column(
                        modifier = Modifier.padding(20.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(
                            text = "웹앱에서 사용 중인 동일한 Google 계정으로\n1회 로그인하면 위젯이 자동으로 동기화됩니다.",
                            fontSize = 13.sp,
                            lineHeight = 20.sp,
                            color = Zinc700,
                            textAlign = TextAlign.Center,
                        )
                        Spacer(modifier = Modifier.height(16.dp))
                        Button(
                            onClick = onSignIn,
                            enabled = !isBusy,
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Zinc900,
                                contentColor = Color.White,
                            ),
                        ) {
                            if (isBusy) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    color = Color.White,
                                    strokeWidth = 2.dp,
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                            }
                            Text(
                                text = "Google 계정으로 로그인",
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }
                }
            } else {
                val totalCount = snapshot.entries.size
                val openTaskCount = snapshot.entries.count { it.type == "task" && it.status == "open" }
                val syncedTimeText = if (snapshot.lastSyncedMillis > 0L) {
                    SimpleDateFormat("HH:mm", Locale.KOREA).format(Date(snapshot.lastSyncedMillis))
                } else {
                    "-"
                }

                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = Zinc50,
                    border = BorderStroke(1.dp, Zinc200),
                ) {
                    Column(modifier = Modifier.padding(18.dp)) {
                        Text(
                            text = snapshot.userEmail ?: "로그인됨",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Zinc900,
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(
                                text = "오늘 기록 ${totalCount}건 · 미완료 ${openTaskCount}건",
                                fontSize = 12.sp,
                                color = Zinc700,
                            )
                            Text(
                                text = "동기화 $syncedTimeText",
                                fontSize = 12.sp,
                                color = Zinc400,
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(14.dp))

                Button(
                    onClick = onRefresh,
                    enabled = !isBusy,
                    modifier = Modifier.fillMaxWidth().height(46.dp),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Zinc900,
                        contentColor = Color.White,
                    ),
                ) {
                    if (isBusy) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            color = Color.White,
                            strokeWidth = 2.dp,
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                    }
                    Text(
                        text = "위젯 지금 새로고침",
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }

                Spacer(modifier = Modifier.height(8.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedButton(
                        onClick = onOpenWeb,
                        modifier = Modifier.weight(1f).height(44.dp),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, Zinc200),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Zinc900),
                    ) {
                        Text(text = "웹앱 열기", fontSize = 13.sp)
                    }
                    OutlinedButton(
                        onClick = onSignOut,
                        enabled = !isBusy,
                        modifier = Modifier.weight(1f).height(44.dp),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, Zinc200),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Zinc500),
                    ) {
                        Text(text = "로그아웃", fontSize = 13.sp)
                    }
                }

                Spacer(modifier = Modifier.height(14.dp))

                Text(
                    text = "홈 화면 길게 누르기 → 위젯 → 'Bulletlog 오늘'을 추가하세요.",
                    fontSize = 12.sp,
                    color = Zinc400,
                    textAlign = TextAlign.Center,
                )
            }

            if (availableUpdate != null) {
                Spacer(modifier = Modifier.height(16.dp))
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = Zinc50,
                    border = BorderStroke(1.dp, Zinc200),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "새 버전 v${availableUpdate.versionName}",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Zinc900,
                            )
                            Text(
                                text = if (updateDownloadProgress != null) {
                                    "다운로드 중... ${updateDownloadProgress}%"
                                } else {
                                    "버튼 한 번으로 바로 업데이트"
                                },
                                fontSize = 11.sp,
                                color = Zinc500,
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Button(
                            onClick = onInstallUpdate,
                            enabled = updateDownloadProgress == null,
                            shape = RoundedCornerShape(8.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Zinc900,
                                contentColor = Color.White,
                            ),
                        ) {
                            Text(
                                text = if (updateDownloadProgress != null) "${updateDownloadProgress}%" else "업데이트",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }
                }
            }

            if (!statusMessage.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(14.dp))
                Text(
                    text = statusMessage,
                    fontSize = 12.sp,
                    color = Zinc700,
                    textAlign = TextAlign.Center,
                )
            }

            if (!errorMessage.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(14.dp))
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    color = Red50,
                    border = BorderStroke(1.dp, Red200),
                ) {
                    Text(
                        text = errorMessage,
                        modifier = Modifier.padding(12.dp),
                        fontSize = 12.sp,
                        color = Red700,
                        textAlign = TextAlign.Center,
                    )
                }
            }

            Spacer(modifier = Modifier.height(22.dp))

            Text(
                text = if (isCheckingUpdate) {
                    "v${BuildConfig.VERSION_NAME} · 업데이트 확인 중..."
                } else {
                    "v${BuildConfig.VERSION_NAME} · 업데이트 확인"
                },
                fontSize = 11.sp,
                color = Zinc400,
                modifier = Modifier
                    .clickable(enabled = !isCheckingUpdate && updateDownloadProgress == null) {
                        onCheckUpdate()
                    }
                    .padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }
    }
}
