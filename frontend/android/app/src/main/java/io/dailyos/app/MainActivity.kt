package io.dailyos.app

import android.Manifest
import android.app.AlarmManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    private var lastBackPressAt = 0L
    private val notificationPermissionCallbacks = mutableListOf<(Boolean) -> Unit>()
    private var notificationRationaleBeforeRequest = false
    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted || (notificationRationaleBeforeRequest && !shouldShowNotificationPermissionRationale())) {
            DailyOSStore.prefs(this).edit().putBoolean(NOTIFICATION_PERMISSION_DENIED, !granted).apply()
        }
        val callbacks = notificationPermissionCallbacks.toList()
        notificationPermissionCallbacks.clear()
        callbacks.forEach { it(granted) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(DailyNotificationPlugin::class.java)
        registerPlugin(AndroidUpdateBridge::class.java)
        registerPlugin(HapticsPlugin::class.java)
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= 31 && getSystemService(AlarmManager::class.java)?.canScheduleExactAlarms() == false) {
            ReminderSchedule.restore(this)
        }

        val contentView = findViewById<View>(android.R.id.content)
        val initialPaddingLeft = contentView.paddingLeft
        val initialPaddingTop = contentView.paddingTop
        val initialPaddingRight = contentView.paddingRight
        val initialPaddingBottom = contentView.paddingBottom

        ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
            val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(
                initialPaddingLeft + systemBars.left,
                initialPaddingTop + systemBars.top,
                initialPaddingRight + systemBars.right,
                initialPaddingBottom + maxOf(systemBars.bottom, ime.bottom),
            )
            insets
        }
        ViewCompat.requestApplyInsets(contentView)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView == null) {
                    handleExitBackPress()
                    return
                }

                webView.evaluateJavascript(
                    "(function(){ return typeof window.__dailyosHandleBack === 'function' ? String(Boolean(window.__dailyosHandleBack())) : 'false'; })()",
                ) { result ->
                    runOnUiThread {
                        if (result?.contains("true") == true) {
                            return@runOnUiThread
                        }
                        handleExitBackPress()
                    }
                }
            }
        })

        if (Build.VERSION.SDK_INT >= 33 && !NotificationManagerCompat.from(this).areNotificationsEnabled() &&
            !DailyOSStore.prefs(this).getBoolean(NOTIFICATION_PERMISSION_REQUESTED, false) &&
            !shouldShowNotificationPermissionRationale()
        ) {
            requestRuntimeNotificationPermission()
        }
    }

    internal fun notificationPermissionPermanentlyDenied(): Boolean =
        DailyOSStore.prefs(this).getBoolean(NOTIFICATION_PERMISSION_DENIED, false) &&
            !shouldShowNotificationPermissionRationale()

    internal fun requestRuntimeNotificationPermission(onResult: (Boolean) -> Unit = {}) {
        notificationPermissionCallbacks.add(onResult)
        if (notificationPermissionCallbacks.size > 1) return

        notificationRationaleBeforeRequest = shouldShowNotificationPermissionRationale()
        DailyOSStore.prefs(this).edit().putBoolean(NOTIFICATION_PERMISSION_REQUESTED, true).apply()
        notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun shouldShowNotificationPermissionRationale(): Boolean =
        shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)

    private fun handleExitBackPress() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastBackPressAt <= 2_000L) {
            moveTaskToBack(true)
            return
        }

        lastBackPressAt = now
        Toast.makeText(this, R.string.press_back_to_exit, Toast.LENGTH_SHORT).show()
    }

    private companion object {
        const val NOTIFICATION_PERMISSION_REQUESTED = "notification_permission_requested"
        const val NOTIFICATION_PERMISSION_DENIED = "notification_permission_permanently_denied"
    }
}
